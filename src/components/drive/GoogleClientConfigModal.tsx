import { useEffect, useState } from 'react'
import { AlertTriangle, Check, Copy, KeyRound, RefreshCw, WifiOff } from 'lucide-react'
import {
  asGoogleClientConfigError,
  getGoogleClientId,
  GOOGLE_CLIENT_ID_SETUP_MESSAGE,
  GoogleClientConfigError,
  isValidGoogleClientIdFormat,
  sanitizeGoogleClientId,
  saveGoogleClientId,
} from '../../services/drive/googleDriveService'
import { Field, Modal } from '../shared'

export const GoogleClientConfigModal = ({
  initialError,
  title = 'إعداد ربط حساب قوقل (Google Client ID)',
  onRetry,
  onSkipWithoutSync,
  onClose,
}: {
  initialError?: GoogleClientConfigError | null
  title?: string
  onRetry: () => Promise<void> | void
  onSkipWithoutSync: () => void
  onClose: () => void
}) => {
  const [clientIdInput, setClientIdInput] = useState(() => getGoogleClientId())
  const [modalError, setModalError] = useState<string>('')
  const [technicalDetail, setTechnicalDetail] = useState<string>(initialError?.technicalDetail ?? '')
  const [busy, setBusy] = useState(false)
  const [copiedOrigin, setCopiedOrigin] = useState(false)

  useEffect(() => {
    setTechnicalDetail(initialError?.technicalDetail ?? '')
    setModalError('')
  }, [initialError])

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : ''

  const handleCopyOrigin = async () => {
    if (!currentOrigin) return
    try {
      await navigator.clipboard?.writeText(currentOrigin)
      setCopiedOrigin(true)
      window.setTimeout(() => setCopiedOrigin(false), 2000)
    } catch {
      // clipboard unavailable in restricted contexts
    }
  }

  const handleRetrySubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    const clean = sanitizeGoogleClientId(clientIdInput)
    if (!clean) {
      setModalError('يرجى لصق Google Client ID الصحيح أولاً قبل إعادة المحاولة، أو اختر «تخطي الآن والعمل بدون مزامنة».')
      return
    }
    if (clean.startsWith('GOCSPX-')) {
      setModalError('القيمة الملصقة هي Client Secret (تبدأ بـ GOCSPX-) وليست Client ID. الصق Client ID الذي ينتهي بـ .apps.googleusercontent.com')
      return
    }
    if (!isValidGoogleClientIdFormat(clean)) {
      setModalError('صيغة Google Client ID غير صالحة. يجب أن يكون معرف Web Client ID بالشكل: 1234567890-xxxx.apps.googleusercontent.com')
      return
    }

    setBusy(true)
    setModalError('')
    saveGoogleClientId(clean)
    setClientIdInput(clean)
    try {
      await onRetry()
      onClose()
    } catch (issue) {
      const configErr = asGoogleClientConfigError(issue)
      if (configErr) {
        setTechnicalDetail(configErr.technicalDetail ?? '')
        setModalError('')
      } else {
        setModalError(issue instanceof Error ? issue.message : 'تعذّر إتمام الربط مع قوقل. تحقق من الإعدادات ثم أعد المحاولة.')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={title} onClose={onClose} wide>
      <form className="form-stack" onSubmit={event => void handleRetrySubmit(event)}>
        <div className="google-setup-alert" role="alert">
          <div className="google-setup-alert-head">
            <AlertTriangle size={20} />
            <strong>مطلوب إعداد معرف عميل قوقل (Google Client ID)</strong>
          </div>
          <p className="google-setup-message">{GOOGLE_CLIENT_ID_SETUP_MESSAGE}</p>
          {technicalDetail && (
            <small className="google-setup-detail">سبب الفشل المرصود: {technicalDetail}</small>
          )}
        </div>

        <div className="google-origin-box">
          <div>
            <small>رابط موقعك الذي يجب إضافته في <code>Authorized JavaScript origins</code>:</small>
            <strong dir="ltr">{currentOrigin || 'http://localhost:5173'}</strong>
          </div>
          {currentOrigin && (
            <button type="button" className="button button-outline tiny-btn" onClick={() => void handleCopyOrigin()}>
              {copiedOrigin ? <><Check size={14} /> تم النسخ</> : <><Copy size={14} /> نسخ الرابط</>}
            </button>
          )}
        </div>

        <Field label="الصق Google Client ID (نوع Web) هنا">
          <input
            autoFocus
            dir="ltr"
            value={clientIdInput}
            onChange={e => {
              setClientIdInput(e.target.value)
              if (modalError) setModalError('')
            }}
            placeholder="123456789012-xxxxxxxxxxxxxxxxxxxxxxxx.apps.googleusercontent.com"
          />
        </Field>

        {modalError && (
          <div className="inline-alert" role="alert">
            <AlertTriangle size={16} />
            <span>{modalError}</span>
          </div>
        )}

        <div className="google-setup-steps">
          <span><KeyRound size={14} /> يُحفظ المعرف محلياً على متصفحك لإتمام ربط قوقل دون إرسال مفاتيح سرية.</span>
        </div>

        <div className="modal-actions">
          <button
            type="button"
            className="button button-outline"
            disabled={busy}
            onClick={onSkipWithoutSync}
          >
            <WifiOff size={15} /> تخطي الآن والعمل بدون مزامنة
          </button>
          <button
            type="submit"
            className="button button-primary"
            disabled={busy}
          >
            <RefreshCw size={15} /> {busy ? 'جارٍ إعادة المحاولة...' : 'إعادة المحاولة'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
