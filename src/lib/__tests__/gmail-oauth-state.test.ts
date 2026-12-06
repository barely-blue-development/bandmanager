import { beforeEach, describe, expect, it } from 'vitest'
import {
  GMAIL_OAUTH_STATE_KEY,
  consumeExpectedGmailOAuthState,
  saveExpectedGmailOAuthState,
} from '../gmail-oauth-state'

describe('state OAuth Gmail côté navigateur (BAR-19)', () => {
  beforeEach(() => sessionStorage.clear())

  it('accepte le state enregistré, une seule fois', () => {
    saveExpectedGmailOAuthState('abc.def')
    expect(consumeExpectedGmailOAuthState('abc.def')).toBe(true)
    expect(sessionStorage.getItem(GMAIL_OAUTH_STATE_KEY)).toBeNull()
    expect(consumeExpectedGmailOAuthState('abc.def')).toBe(false)
  })

  it('refuse un state différent et le consomme quand même', () => {
    saveExpectedGmailOAuthState('abc.def')
    expect(consumeExpectedGmailOAuthState('autre.state')).toBe(false)
    expect(sessionStorage.getItem(GMAIL_OAUTH_STATE_KEY)).toBeNull()
  })

  it('refuse si aucun state n’a été initié dans cet onglet', () => {
    expect(consumeExpectedGmailOAuthState('abc.def')).toBe(false)
  })

  it('refuse si le callback ne contient pas de state', () => {
    saveExpectedGmailOAuthState('abc.def')
    expect(consumeExpectedGmailOAuthState(null)).toBe(false)
  })
})
