import { Alert, Box, Button, CircularProgress, Container, Paper, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../hooks/useAuth'
import { useAuthStore } from '../store/authStore'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'

const AUTH_ERROR_STORAGE_KEY = 'fish-analytics-auth-error'

export function LoginPage() {
  const { t } = useTranslation('auth')
  const { loginWithGoogle, loading, user } = useAuth()
  const authErrorCode = useAuthStore((state) => state.authErrorCode)
  const setAuthErrorCode = useAuthStore((state) => state.setAuthErrorCode)
  const navigate = useNavigate()
  const [loginRequested, setLoginRequested] = useState(false)
  const [localAuthError, setLocalAuthError] = useState<string | null>(null)
  const [persistedErrorCode, setPersistedErrorCode] = useState<string | null>(() =>
    window.localStorage.getItem(AUTH_ERROR_STORAGE_KEY))
  const isSigningIn = loginRequested

  const errorMessage = (code: string | null) => {
    if (!code) return null
    if (code === 'auth/user-not-whitelisted') return t('errorNotWhitelisted')
    if (code === 'auth/popup-closed-by-user') return t('errorPopupClosed')
    if (code === 'auth/unauthorized-domain') return t('errorUnauthorizedDomain')
    if (code === 'auth/operation-not-allowed') return t('errorOperationNotAllowed')
    return `${t('errorGeneric')} (${code})`
  }
  const authError = localAuthError ?? errorMessage(authErrorCode ?? persistedErrorCode)

  useEffect(() => {
    if (user) {
      navigate('/dashboard', { replace: true })
    }
  }, [user, navigate])

  const handleLoginClick = async () => {
    if (loginRequested || loading) return
    setAuthErrorCode(null)
    window.localStorage.removeItem(AUTH_ERROR_STORAGE_KEY)
    setPersistedErrorCode(null)
    setLocalAuthError(null)
    setLoginRequested(true)
    try {
      await loginWithGoogle()
    } catch (error) {
      const code = (error as { code?: string })?.code
      if (code === 'auth/user-not-whitelisted') {
        setLocalAuthError(t('errorNotWhitelisted'))
      } else if (code === 'auth/popup-closed-by-user') {
        setLocalAuthError(t('errorPopupClosed'))
      } else if (code === 'auth/unauthorized-domain') {
        setLocalAuthError(t('errorUnauthorizedDomain'))
      } else if (code === 'auth/operation-not-allowed') {
        setLocalAuthError(t('errorOperationNotAllowed'))
      } else {
        setLocalAuthError(`${t('errorGeneric')} ${code ? `(${code})` : ''}`.trim())
      }
    } finally {
      setLoginRequested(false)
    }
  }

  return (
    <Box
      sx={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'linear-gradient(135deg, #1565C0 0%, #00897B 100%)',
      }}
    >
      <Container maxWidth="sm">
        <Paper elevation={6} sx={{ p: 6, textAlign: 'center', borderRadius: 4 }}>
          <Box sx={{ fontSize: 64, mb: 2 }}>🎣</Box>
          <Typography variant="h4" gutterBottom sx={{ fontWeight: 700 }}>
            {t('loginTitle')}
          </Typography>
          <Typography variant="body1" color="text.secondary" sx={{ mb: 4 }}>
            {t('loginSubtitle')}
          </Typography>
          {authError && <Alert severity="error" sx={{ mb: 2 }}>{authError}</Alert>}
          <Button
            variant="contained"
            size="large"
            onClick={handleLoginClick}
            disabled={isSigningIn}
            startIcon={isSigningIn ? <CircularProgress size={20} color="inherit" /> : undefined}
            sx={{ px: 4, py: 1.5 }}
          >
            {isSigningIn ? t('loggingIn') : t('loginWith')}
          </Button>
          {loading && !isSigningIn && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
              Controllo sessione in corso...
            </Typography>
          )}
        </Paper>
      </Container>
    </Box>
  )
}
