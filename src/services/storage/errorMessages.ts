import { asGoogleClientConfigError, GOOGLE_CLIENT_ID_SETUP_MESSAGE } from '../drive/googleDriveService'

export const arabicErrorMessage = (error: unknown, fallback: string): string => {
  const clientConfigErr = asGoogleClientConfigError(error)
  if (clientConfigErr) return GOOGLE_CLIENT_ID_SETUP_MESSAGE
  if (!(error instanceof Error)) return fallback
  const message = error.message.toLowerCase()
  if (message.includes('invalid login') || message.includes('invalid credentials')) return 'رقم الجوال أو كلمة المرور غير صحيحة'
  if (message.includes('already registered') || message.includes('user already')) return 'هذا الرقم مسجل من قبل، جرّب تسجيل الدخول'
  if (message.includes('phone') && message.includes('valid')) return 'تحقق من كتابة رقم الجوال بصيغته الصحيحة'
  if (message.includes('password') && message.includes('at least')) return 'كلمة المرور يجب أن تكون 6 أحرف على الأقل'
  if (message.includes('network') || message.includes('fetch')) return 'تعذّر الاتصال بالإنترنت، بياناتك محفوظة على هذا الجهاز'
  if (/[\u0600-\u06ff]/.test(error.message)) return error.message
  return fallback
}
