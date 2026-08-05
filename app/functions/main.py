"""Server-side fish re-identification for Fish Analytics.

The Storage trigger is idempotent per object generation. MiewID is loaded lazily
and kept in memory for warm invocations. Thresholds are deliberately configurable:
they must be calibrated with representative photos before production rollout.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import time
import uuid
from datetime import datetime, timezone

from firebase_admin import firestore, initialize_app, storage
from firebase_functions import firestore_fn, options, storage_fn
from google.cloud.firestore_v1.base_query import FieldFilter
from google.cloud.firestore_v1.base_vector_query import DistanceMeasure
from google.cloud.firestore_v1.vector import Vector
from fish_model import (
    EMBEDDING_DIMENSIONS,
    EMBEDDING_VERSION,
    MODEL_NAME,
    MODEL_VERSION,
    embedding,
    species_key,
)

initialize_app()

MATCH_THRESHOLD = float(os.getenv("FISH_MATCH_THRESHOLD", "0.70"))
POSSIBLE_MATCH_THRESHOLD = float(os.getenv("FISH_POSSIBLE_MATCH_THRESHOLD", "0.64"))
REGION = os.getenv("FISH_FUNCTION_REGION", "us-east1")
PATH_RE = re.compile(r"^users/([^/]+)/catches/([^/]+)/([^/]+)$")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _log_event(event: str, **fields) -> None:
    """Write one JSON line so Cloud Logging stores it as a structured payload."""
    print(json.dumps({"event": event, **fields}, default=str, separators=(",", ":")), flush=True)


def _nearest_candidate(uid: str, catch_id: str, species_key: str, vector: list[float]):
    db = firestore.client()
    embeddings = db.collection("users").document(uid).collection("fishEmbeddings")
    filtered = embeddings.where(filter=FieldFilter("speciesKey", "==", species_key)).where(
        filter=FieldFilter("embeddingVersion", "==", EMBEDDING_VERSION)
    )
    nearest = filtered.find_nearest(
        vector_field="embedding",
        query_vector=Vector(vector),
        distance_measure=DistanceMeasure.COSINE,
        limit=10,
        distance_result_field="vectorDistance",
    )
    for snapshot in nearest.stream():
        data = snapshot.to_dict()
        if data.get("catchId") == catch_id:
            continue
        distance = float(data.get("vectorDistance", 2.0))
        candidate_catch = (
            db.collection("users").document(uid).collection("catches").document(data["catchId"]).get()
        )
        if candidate_catch.exists:
            return data["catchId"], 1.0 - distance, candidate_catch.to_dict()
    return None


def _record_failure(uid: str, catch_id: str, code: str) -> None:
    firestore.client().document(f"users/{uid}/catches/{catch_id}").update({
        "fishIdentification.status": "failed",
        "fishIdentification.errorCode": code,
        "fishIdentification.computedAt": _now(),
        "metadata.updatedAt": _now(),
    })


@firestore.transactional
def _merge_photo_result(
    transaction,
    catch_ref,
    fish_collection,
    event_token: str,
    candidate_id: str | None,
    score: float | None,
    candidate_fish_id: str | None,
    catch_data: dict,
) -> str | None:
    current = catch_ref.get(transaction=transaction).to_dict()
    identification = current.get("fishIdentification", {})
    processed = set(identification.get("processedGenerations", []))
    processed.add(event_token)
    previous_score = identification.get("candidateSimilarity")
    if score is not None and (previous_score is None or score > previous_score):
        identification["candidateSimilarity"] = score
        identification["candidateCatchId"] = candidate_id
        identification["candidateFishId"] = candidate_fish_id
    identification["processedGenerations"] = sorted(processed)
    identification["processedPhotos"] = len(processed)

    expected = int(identification.get("expectedPhotos", 1))
    if len(processed) < expected:
        identification["status"] = "processing"
        transaction.update(catch_ref, {"fishIdentification": identification, "metadata.updatedAt": _now()})
        return None

    best_score = identification.get("candidateSimilarity")
    fish_id = identification.get("candidateFishId")
    if best_score is not None and best_score >= MATCH_THRESHOLD and fish_id:
        status = "matched"
        transaction.set(fish_collection.document(fish_id), {
            "lastCatchAt": catch_data["catchAt"],
            "catchCount": firestore.Increment(1),
            "updatedAt": _now(),
        }, merge=True)
    else:
        fish_id = uuid.uuid4().hex
        status = "possible_match" if best_score is not None and best_score >= POSSIBLE_MATCH_THRESHOLD else "unique"
        transaction.set(fish_collection.document(fish_id), {
            "speciesKey": species_key(catch_data["species"]),
            "representativeCatchId": catch_ref.id,
            "firstCatchAt": catch_data["catchAt"],
            "lastCatchAt": catch_data["catchAt"],
            "catchCount": 1,
            "createdAt": _now(),
            "updatedAt": _now(),
        })

    identification.update({
        "status": status,
        "fishId": fish_id,
        "bestMatchCatchId": identification.get("candidateCatchId"),
        "similarity": best_score,
        "model": {
            "name": MODEL_NAME,
            "version": MODEL_VERSION,
            "embeddingVersion": EMBEDDING_VERSION,
            "dimensions": EMBEDDING_DIMENSIONS,
        },
        "errorCode": None,
        "computedAt": _now(),
    })
    transaction.update(catch_ref, {"fishIdentification": identification, "metadata.updatedAt": _now()})
    return fish_id


@storage_fn.on_object_finalized(
    region=REGION,
    memory=options.MemoryOption.GB_2,
    timeout_sec=300,
    max_instances=5,
)
def identify_fish_photo(event: storage_fn.CloudEvent[storage_fn.StorageObjectData]) -> None:
    started_at = time.monotonic()
    obj = event.data
    object_name = obj.name or ""
    generation = str(obj.generation or "unknown")
    _log_event(
        "fish_identification_started",
        storagePath=object_name,
        storageGeneration=generation,
        contentType=obj.content_type,
    )
    match = PATH_RE.match(object_name)
    if not match:
        _log_event("fish_identification_skipped", reason="unsupported_path", storagePath=object_name)
        return
    if obj.content_type not in {"image/jpeg", "image/png"}:
        _log_event(
            "fish_identification_skipped",
            reason="unsupported_content_type",
            storagePath=object_name,
            contentType=obj.content_type,
        )
        return

    uid, catch_id, photo_name = match.groups()
    embedding_id = hashlib.sha256(f"{object_name}:{generation}".encode()).hexdigest()
    db = firestore.client()
    catch_ref = db.document(f"users/{uid}/catches/{catch_id}")
    embedding_ref = db.document(f"users/{uid}/fishEmbeddings/{embedding_id}")
    if embedding_ref.get().exists:
        _log_event(
            "fish_identification_skipped",
            reason="already_processed",
            uid=uid,
            catchId=catch_id,
            storagePath=object_name,
        )
        return

    catch_snapshot = catch_ref.get()
    if not catch_snapshot.exists:
        _log_event(
            "fish_identification_skipped",
            reason="catch_not_found",
            uid=uid,
            catchId=catch_id,
            storagePath=object_name,
        )
        return
    catch_data = catch_snapshot.to_dict()
    catch_ref.update({"fishIdentification.status": "processing", "metadata.updatedAt": _now()})

    local_path = f"/tmp/{embedding_id}.image"
    try:
        storage.bucket(obj.bucket).blob(obj.name).download_to_filename(local_path)
        vector = embedding(local_path)
        _log_event(
            "fish_embedding_computed",
            uid=uid,
            catchId=catch_id,
            storagePath=object_name,
            dimensions=len(vector),
            durationMs=round((time.monotonic() - started_at) * 1000),
        )
        candidate = _nearest_candidate(uid, catch_id, species_key(catch_data["species"]), vector)

        candidate_id = candidate[0] if candidate else None
        score = candidate[1] if candidate else None
        candidate_fish_id = (
            candidate[2].get("fishIdentification", {}).get("fishId") if candidate else None
        )
        _log_event(
            "fish_candidate_evaluated",
            uid=uid,
            catchId=catch_id,
            candidateCatchId=candidate_id,
            similarity=score,
            match=bool(score is not None and score >= MATCH_THRESHOLD and candidate_fish_id),
        )
        embedding_ref.set({
            "catchId": catch_id,
            "photoStoragePath": obj.name,
            "photoName": photo_name,
            "speciesKey": species_key(catch_data["species"]),
            "fishId": None,
            "embedding": Vector(vector),
            "dimensions": EMBEDDING_DIMENSIONS,
            "modelName": MODEL_NAME,
            "modelVersion": MODEL_VERSION,
            "embeddingVersion": EMBEDDING_VERSION,
            "storageGeneration": generation,
            "createdAt": _now(),
        })

        user_ref = db.collection("users").document(uid)
        fish_id = _merge_photo_result(
            db.transaction(),
            catch_ref,
            user_ref.collection("fish"),
            embedding_id,
            candidate_id,
            score,
            candidate_fish_id,
            catch_data,
        )
        if fish_id:
            for doc in user_ref.collection("fishEmbeddings").where(
                filter=FieldFilter("catchId", "==", catch_id)
            ).stream():
                doc.reference.update({"fishId": fish_id})
        _log_event(
            "fish_identification_completed",
            uid=uid,
            catchId=catch_id,
            fishId=fish_id,
            candidateCatchId=candidate_id,
            similarity=score,
            durationMs=round((time.monotonic() - started_at) * 1000),
        )
    except Exception as exc:  # A user-visible retry action can safely enqueue a fresh generation.
        _log_event(
            "fish_identification_failed",
            uid=uid,
            catchId=catch_id,
            storagePath=object_name,
            errorCode=type(exc).__name__,
            durationMs=round((time.monotonic() - started_at) * 1000),
        )
        logging.exception("Fish identification failed for %s", obj.name)
        _record_failure(uid, catch_id, type(exc).__name__)
        raise
    finally:
        try:
            os.remove(local_path)
        except FileNotFoundError:
            pass


@firestore_fn.on_document_deleted(
    document="users/{uid}/catches/{catch_id}",
    region=REGION,
    memory=options.MemoryOption.MB_512,
    max_instances=5,
)
def cleanup_fish_identification(event: firestore_fn.Event[firestore_fn.DocumentSnapshot | None]) -> None:
    if event.data is None:
        return
    uid = event.params["uid"]
    catch_id = event.params["catch_id"]
    deleted = event.data.to_dict() or {}
    user_ref = firestore.client().collection("users").document(uid)
    for snapshot in user_ref.collection("fishEmbeddings").where("catchId", "==", catch_id).stream():
        snapshot.reference.delete()

    fish_id = deleted.get("fishIdentification", {}).get("fishId")
    if not fish_id:
        return
    fish_ref = user_ref.collection("fish").document(fish_id)
    fish_snapshot = fish_ref.get()
    if not fish_snapshot.exists:
        return
    if int(fish_snapshot.to_dict().get("catchCount", 1)) <= 1:
        fish_ref.delete()
    else:
        fish_ref.update({"catchCount": firestore.Increment(-1), "updatedAt": _now()})
