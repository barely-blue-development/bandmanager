// BAR-1186 : liens de la bêta fermée, affichés seulement pour une adresse https configurée.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BETA_FEEDBACK_LABEL, BETA_TERMS_LABEL, betaLinks, buildBetaLinks, httpsUrlOrNull } from '../beta-links'

const FORM = 'https://forms.gle/AbC123exemple'
const TERMS = 'https://docs.google.com/document/d/e/exemple/pub'

describe('httpsUrlOrNull', () => {
  it.each([undefined, null, '', '   '])('valeur absente ou vide (%j) : pas d’adresse', (value) => {
    expect(httpsUrlOrNull(value)).toBeNull()
  })

  it('adresse https : gardée telle quelle', () => {
    expect(httpsUrlOrNull(FORM)).toBe(FORM)
    expect(httpsUrlOrNull('https://docs.google.com/forms/d/e/x/viewform?usp=sf_link')).toBe(
      'https://docs.google.com/forms/d/e/x/viewform?usp=sf_link'
    )
  })

  it('espaces autour (copier-coller dans Vercel) : retirés', () => {
    expect(httpsUrlOrNull(`  ${FORM}\n`)).toBe(FORM)
  })

  it.each([
    ['http://forms.gle/AbC123exemple'],
    ['javascript:alert(1)'],
    ['data:text/html,<p>piège</p>'],
    ['mailto:beta@example.com'],
    ['ftp://example.com/conditions.pdf'],
    ['//forms.gle/AbC123exemple'],
    ['/conditions'],
    ['forms.gle/AbC123exemple'],
    ['https://'],
    ['https://exa mple.com'],
  ])('« %s » : ignorée', (value) => {
    expect(httpsUrlOrNull(value)).toBeNull()
  })
})

describe('buildBetaLinks', () => {
  it('aucune adresse : aucun lien', () => {
    expect(buildBetaLinks(undefined, undefined)).toEqual([])
    expect(buildBetaLinks('', '  ')).toEqual([])
  })

  it('deux adresses : « Un problème, une idée ? » puis « Conditions de la bêta »', () => {
    expect(buildBetaLinks(FORM, TERMS)).toEqual([
      { id: 'feedback', label: BETA_FEEDBACK_LABEL, href: FORM },
      { id: 'terms', label: BETA_TERMS_LABEL, href: TERMS },
    ])
  })

  it('chaque lien dépend de sa seule adresse', () => {
    expect(buildBetaLinks(FORM, 'http://exemple.org/conditions').map((l) => l.id)).toEqual(['feedback'])
    expect(buildBetaLinks(undefined, TERMS).map((l) => l.id)).toEqual(['terms'])
  })

  it('libellés de Léa (BAR-1185) : espace insécable avant « ? »', () => {
    expect(BETA_FEEDBACK_LABEL).toBe('Un problème, une idée\u00a0?')
    expect(BETA_TERMS_LABEL).toBe('Conditions de la bêta')
  })
})

describe('betaLinks — variables de build', () => {
  beforeEach(() => {
    // Valeurs explicites : un .env local ne change pas le résultat des tests.
    vi.stubEnv('VITE_BETA_FEEDBACK_URL', '')
    vi.stubEnv('VITE_BETA_TERMS_URL', '')
  })

  it('variables vides : aucun lien', () => {
    expect(betaLinks()).toEqual([])
  })

  it('lit VITE_BETA_FEEDBACK_URL et VITE_BETA_TERMS_URL à l’appel', () => {
    vi.stubEnv('VITE_BETA_FEEDBACK_URL', FORM)
    expect(betaLinks().map((l) => l.href)).toEqual([FORM])
    vi.stubEnv('VITE_BETA_TERMS_URL', TERMS)
    expect(betaLinks().map((l) => l.href)).toEqual([FORM, TERMS])
  })
})
