export const namePartCount = (name: string) => name.trim().split(/\s+/).filter(Boolean).length

export const hasTripleName = (name: string) => namePartCount(name) >= 3
