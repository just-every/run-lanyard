export const brandAccent = (color?: string | null): string | undefined =>
  typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color.trim()) ? color.trim() : undefined
