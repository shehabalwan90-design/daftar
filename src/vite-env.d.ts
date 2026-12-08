/// <reference types="vite/client" />

interface GoogleTokenResponse {
  access_token: string
  expires_in?: number
  scope?: string
  token_type?: string
  error?: string
  error_description?: string
}

interface GoogleTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void
}

interface GoogleOAuth2Namespace {
  initTokenClient: (config: {
    client_id: string
    scope: string
    callback: (response: GoogleTokenResponse) => void
    error_callback?: (error: { type: string; message?: string }) => void
    prompt?: string
  }) => GoogleTokenClient
  revoke?: (token: string, done?: () => void) => void
}

interface Window {
  SpeechRecognition?: new () => SpeechRecognition
  webkitSpeechRecognition?: new () => SpeechRecognition
  google?: {
    accounts?: {
      oauth2?: GoogleOAuth2Namespace
    }
  }
}

interface SpeechRecognition extends EventTarget {
  lang: string
  interimResults: boolean
  maxAlternatives: number
  onresult: ((event: SpeechRecognitionEvent) => void) | null
  onerror: (() => void) | null
  start(): void
}

interface SpeechRecognitionEvent extends Event {
  results: SpeechRecognitionResultList
}
