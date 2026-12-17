import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Initiales d'un nom pour un avatar : première lettre du premier et du dernier mot,
 * en majuscules. Les mentions entre parenthèses ou crochets et la ponctuation sont
 * ignorées : « Nina Robert (recette) » → « NR », pas « NR( » (BAR-406).
 * Aucun mot lisible → `fallback`.
 */
export function nameInitials(name: string | null | undefined, fallback = '?'): string {
  const words: string[] =
    (name ?? '')
      .normalize('NFC')
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      .match(/\p{L}[\p{L}\p{M}'’-]*/gu) ?? []
  if (words.length === 0) return fallback
  // Array.from : première lettre entière, même hors du plan multilingue de base.
  const initial = (word: string) => Array.from(word)[0] ?? ''
  const last = words.length > 1 ? initial(words[words.length - 1]) : ''
  return `${initial(words[0])}${last}`.toLocaleUpperCase('fr-FR')
}
