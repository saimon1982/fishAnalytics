# Fish re-identification function

`identify_fish_photo` is a second-generation Storage-triggered Firebase Function.
It loads the pinned MiewID-msv3 model, computes one embedding for each uploaded
catch photo, performs a Firestore nearest-neighbour query, and writes the result
back to the catch document.

## Important pre-deploy gate

The calibrated defaults (`0.70` match, `0.64` possible match) come from the local
124-photo benchmark (14 individuals, two species). The automatic threshold had no
false positives in that dataset. Because most same-fish photos are consecutive
shots, monitor production results and recalibrate with real recaptures.

MiewID expects a cropped animal. The current deterministic preprocessing corrects
EXIF orientation and pads the image without distortion. Add the Fishial
segmentation model only after its measured benefit justifies its extra cold-start
and compute cost.

## Required vector index

Create the composite vector index (replace the database ID if needed):

```bash
gcloud firestore indexes composite create \
  --collection-group=fishEmbeddings \
  --query-scope=COLLECTION \
  --field-config=order=ASCENDING,field-path=speciesKey \
  --field-config=order=ASCENDING,field-path=embeddingVersion \
  --field-config field-path=embedding,vector-config='{"dimension":"1024", "flat": "{}"}' \
  --database='(default)'
```

## Configuration

- `FISH_FUNCTION_REGION` (default `us-east1`): matches the current Storage bucket.
- `MIEWID_MODEL_REVISION` (default pinned revision): change only with a migration.
- `FISH_MATCH_THRESHOLD`: calibrated automatic-match threshold.
- `FISH_POSSIBLE_MATCH_THRESHOLD`: calibrated review threshold.

Deploy from `app/`:

```bash
firebase deploy --only functions:identify_fish_photo,functions:cleanup_fish_identification,firestore:rules,firestore:indexes
```

The model is downloaded once per cold instance into the Hugging Face cache. A
production hardening step can mirror the pinned model artifact into the project's
Cloud Storage bucket to remove the external runtime dependency.

## Threshold benchmark

Create a CSV with `image_path,fish_id,species`, then run:

```bash
python benchmark.py benchmark.csv > threshold-report.csv
```

Choose the automatic threshold primarily by false-positive rate; for this use case
missing a recapture is safer than linking two different fish.
