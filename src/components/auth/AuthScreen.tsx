import { useState } from 'react'
import { CheckCircle2, Globe, LockKeyhole, Phone, Store, UserPlus, WifiOff } from 'lucide-react'
import { shopTypes } from '../../constants/shopTypes'
import { currencies } from '../../services/ledger/currency'
import { saveGoogleClientId } from '../../services/drive/googleDriveService'
import { arabicErrorMessage } from '../../services/storage/errorMessages'
import type { CurrencyCode, ShopType, UserAccount } from '../../types/ledger.types'
import { Field, Modal } from '../shared'

export const AuthScreen = ({
  needsShopSetup,
  account,
  isOnline,
  onSignInPhone,
  onSignUpPhone,
  onSignInGoogle,
  onCompleteShopSetup,
  onSignOut,
}: {
  needsShopSetup: boolean
  account: UserAccount | null
  isOnline: boolean
  onSignInPhone: (phone: string, password: string) => Promise<void>
  onSignUpPhone: (input: {
    shopName: string
    ownerName: string
    phone: string
    email?: string
    password: string
    type: ShopType
    customType?: string
    currency: CurrencyCode
  }) => Promise<unknown>
  onSignInGoogle: () => Promise<{ needsGoogleClientId?: boolean; redirected?: boolean } | unknown>
  onCompleteShopSetup: (input: {
    shopName: string
    ownerName: string
    phone: string
    type: ShopType
    customType?: string
    currency: CurrencyCode
  }) => Promise<void>
  onSignOut: () => Promise<void>
}) => {
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [shopName, setShopName] = useState('')
  const [ownerName, setOwnerName] = useState(account?.ownerName ?? '')
  const [email, setEmail] = useState('')
  const [shopType, setShopType] = useState<ShopType>('grocery')
  const [customType, setCustomType] = useState('')
  const [currency, setCurrency] = useState<CurrencyCode>('YER')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showClientIdPrompt, setShowClientIdPrompt] = useState(false)
  const [googleClientIdInput, setGoogleClientIdInput] = useState('')

  const handleLogin = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await onSignInPhone(phone, password)
    } catch (issue) {
      setError(arabicErrorMessage(issue, 'تعذّر تسجيل الدخول'))
    } finally {
      setBusy(false)
    }
  }

  const handleSignUp = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await onSignUpPhone({
        shopName,
        ownerName,
        phone,
        email: email.trim() || undefined,
        password,
        type: shopType,
        customType: shopType === 'other' ? customType : undefined,
        currency,
      })
    } catch (issue) {
      setError(arabicErrorMessage(issue, 'تعذّر إنشاء الحساب'))
    } finally {
      setBusy(false)
    }
  }

  const handleGoogle = async () => {
    setBusy(true)
    setError('')
    try {
      const res = await onSignInGoogle()
      if (res && typeof res === 'object' && 'needsGoogleClientId' in res && res.needsGoogleClientId) {
        setShowClientIdPrompt(true)
      }
    } catch (issue) {
      setError(arabicErrorMessage(issue, 'تعذّر تسجيل الدخول بحساب قوقل'))
    } finally {
      setBusy(false)
    }
  }

  const handleCompleteShop = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await onCompleteShopSetup({
        shopName,
        ownerName: ownerName || account?.ownerName || 'مالك المحل',
        phone,
        type: shopType,
        customType: shopType === 'other' ? customType : undefined,
        currency,
      })
    } catch (issue) {
      setError(arabicErrorMessage(issue, 'تعذّر إنشاء المحل'))
    } finally {
      setBusy(false)
    }
  }

  if (needsShopSetup && account) {
    return (
      <div className="auth-shell" dir="rtl">
        <section className="auth-card auth-card-wide">
          <div className="auth-brand-row">
            <div className="brand-mark">د</div>
            <div>
              <h1>إعداد محلك الجديد</h1>
              <p>أهلاً {account.ownerName} {account.email ? `(${account.email})` : ''} — أنشئ دفتراً نظيفاً خاصاً بمحلك</p>
            </div>
          </div>

          <form className="form-stack" onSubmit={event => void handleCompleteShop(event)}>
            <div className="shop-type-grid">
              {shopTypes.map(item => (
                <button
                  type="button"
                  key={item.id}
                  className={`shop-type-option ${shopType === item.id ? 'selected' : ''}`}
                  onClick={() => setShopType(item.id)}
                >
                  <span>{item.icon}</span>
                  <strong>{item.label}</strong>
                </button>
              ))}
            </div>
            {shopType === 'other' && (
              <Field label="نوع المحل">
                <input required value={customType} onChange={e => setCustomType(e.target.value)} placeholder="اكتب نوع المحل" />
              </Field>
            )}
            <div className="form-row">
              <Field label="اسم المحل">
                <input required autoFocus value={shopName} onChange={e => setShopName(e.target.value)} placeholder="مثال: بقالة السعادة" />
              </Field>
              <Field label="اسم المالك">
                <input required value={ownerName} onChange={e => setOwnerName(e.target.value)} placeholder="اسمك الكامل" />
              </Field>
            </div>
            <div className="form-row">
              <Field label="رقم جوال المحل">
                <input required type="tel" dir="ltr" value={phone} onChange={e => setPhone(e.target.value)} placeholder="9677..." />
              </Field>
              <Field label="العملة">
                <select value={currency} onChange={e => setCurrency(e.target.value as CurrencyCode)}>
                  {currencies.map(c => (
                    <option key={c.code} value={c.code}>{c.label} ({c.symbol})</option>
                  ))}
                </select>
              </Field>
            </div>
            {error && <div className="inline-alert" role="alert">{error}</div>}
            <div className="modal-actions">
              <button type="button" className="button button-quiet" onClick={() => void onSignOut()}>تسجيل خروج</button>
              <button type="submit" className="button button-primary" disabled={busy}>
                <Store size={17} /> {busy ? 'جارٍ الإنشاء...' : 'بدء الدفتر النظيف'}
              </button>
            </div>
          </form>
        </section>
      </div>
    )
  }

  return (
    <div className="auth-shell" dir="rtl">
      <section className={`auth-card ${mode === 'signup' ? 'auth-card-wide' : ''}`}>
        <div className="auth-brand-row">
          <div className="brand-mark">د</div>
          <div>
            <h1>دَفتر — Daftar</h1>
            <p>دفتر حسابات منفصل وآمن لكل محل ومستخدم</p>
          </div>
          {!isOnline && (
            <span className="auth-offline-pill">
              <WifiOff size={14} /> بدون إنترنت
            </span>
          )}
        </div>

        <div className="auth-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={mode === 'login' ? 'active' : ''}
            onClick={() => { setMode('login'); setError('') }}
          >
            <LockKeyhole size={16} /> تسجيل الدخول
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            className={mode === 'signup' ? 'active' : ''}
            onClick={() => { setMode('signup'); setError('') }}
          >
            <UserPlus size={16} /> إنشاء حساب جديد
          </button>
        </div>

        {mode === 'login' ? (
          <form className="form-stack" onSubmit={event => void handleLogin(event)}>
            <Field label="رقم الجوال">
              <input
                required
                autoFocus
                type="tel"
                dir="ltr"
                value={phone}
                onChange={e => setPhone(e.target.value)}
                placeholder="77xxxxxxx أو 9677xxxxxxx"
              />
            </Field>
            <Field label="كلمة المرور">
              <input
                required
                type="password"
                dir="ltr"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="أدخل كلمة المرور"
              />
            </Field>
            {error && <div className="inline-alert" role="alert">{error}</div>}
            <button type="submit" className="button button-primary full-button" disabled={busy}>
              <Phone size={17} /> {busy ? 'جارٍ تسجيل الدخول...' : 'دخول إلى دفتري'}
            </button>
          </form>
        ) : (
          <form className="form-stack" onSubmit={event => void handleSignUp(event)}>
            <div className="shop-type-grid">
              {shopTypes.map(item => (
                <button
                  type="button"
                  key={item.id}
                  className={`shop-type-option ${shopType === item.id ? 'selected' : ''}`}
                  onClick={() => setShopType(item.id)}
                >
                  <span>{item.icon}</span>
                  <strong>{item.label}</strong>
                </button>
              ))}
            </div>
            {shopType === 'other' && (
              <Field label="نوع المحل">
                <input required value={customType} onChange={e => setCustomType(e.target.value)} placeholder="اكتب نوع المحل" />
              </Field>
            )}
            <div className="form-row">
              <Field label="اسم المحل">
                <input required value={shopName} onChange={e => setShopName(e.target.value)} placeholder="مثال: بقالة النور" />
              </Field>
              <Field label="اسمك الكامل">
                <input required value={ownerName} onChange={e => setOwnerName(e.target.value)} placeholder="اسم المالك" />
              </Field>
            </div>
            <div className="form-row">
              <Field label="رقم الجوال">
                <input required type="tel" dir="ltr" value={phone} onChange={e => setPhone(e.target.value)} placeholder="77xxxxxxx" />
              </Field>
              <Field label="كلمة المرور (6 أحرف فأكثر)">
                <input required minLength={6} type="password" dir="ltr" value={password} onChange={e => setPassword(e.target.value)} placeholder="••••••" />
              </Field>
            </div>
            <div className="form-row">
              <Field label="البريد الإلكتروني (اختياري)">
                <input type="email" dir="ltr" value={email} onChange={e => setEmail(e.target.value)} placeholder="name@example.com" />
              </Field>
              <Field label="عملة المحل">
                <select value={currency} onChange={e => setCurrency(e.target.value as CurrencyCode)}>
                  {currencies.map(c => (
                    <option key={c.code} value={c.code}>{c.label} ({c.symbol})</option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="setup-hint">
              <CheckCircle2 size={16} />
              <span>يبدأ حسابك بدفتر نظيف تماماً وخاص بك وحدك (`shop_id` فريد)، بدون أي بيانات تجريبية.</span>
            </div>
            {error && <div className="inline-alert" role="alert">{error}</div>}
            <button type="submit" className="button button-primary full-button" disabled={busy}>
              <UserPlus size={17} /> {busy ? 'جارٍ إنشاء الحساب...' : 'إنشاء حساب وبدء الدفتر النظيف'}
            </button>
          </form>
        )}

        <div className="auth-divider"><span>أو</span></div>

        <button
          type="button"
          className="button button-outline full-button"
          disabled={busy}
          onClick={() => void handleGoogle()}
        >
          <Globe size={17} /> {mode === 'login' ? 'تسجيل الدخول بحساب قوقل' : 'التسجيل بحساب قوقل'}
        </button>

        <p className="auth-privacy-note">
          كل حساب منفصل تماماً عن الآخر ولا يرى أي مستخدم بيانات مستخدم آخر.
        </p>
      </section>

      {showClientIdPrompt && (
        <Modal title="إعداد Google OAuth Client ID" onClose={() => setShowClientIdPrompt(false)}>
          <div className="form-stack">
            <p className="confirm-modal-message">
              لتسجيل الدخول بحساب قوقل مباشرة دون إعداد Supabase، أدخل Google OAuth Client ID الخاص بتطبيقك (أو أضفه في <code>VITE_GOOGLE_CLIENT_ID</code>).
            </p>
            <Field label="Google Client ID">
              <input
                dir="ltr"
                value={googleClientIdInput}
                onChange={e => setGoogleClientIdInput(e.target.value)}
                placeholder="123456789-xxxx.apps.googleusercontent.com"
              />
            </Field>
            <div className="modal-actions">
              <button type="button" className="button button-quiet" onClick={() => setShowClientIdPrompt(false)}>إلغاء</button>
              <button
                type="button"
                className="button button-primary"
                disabled={!googleClientIdInput.trim()}
                onClick={() => {
                  saveGoogleClientId(googleClientIdInput)
                  setShowClientIdPrompt(false)
                  void handleGoogle()
                }}
              >
                حفظ والمتابعة مع قوقل
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
