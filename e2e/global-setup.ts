import { chromium } from '@playwright/test'

/**
 * Vérification avant les tests E2E (BAR-1019) : Chromium a-t-il au moins une police locale ?
 *
 * Sans aucune police locale, Chromium ignore la saisie de Playwright (`fill`, `type`, `press`) dans
 * un champ : aucun événement `input`, la valeur ne change pas, et le test échoue 30 s plus tard,
 * par exemple sur un bouton « Enregistrer » resté désactivé. Les tests sans saisie passent : les
 * échecs ont l'air instables et sans rapport avec le code. Les polices web de l'appli n'y changent
 * rien : le cas se reproduit à l'identique depuis qu'Inter et Outfit sont servies par l'app (BAR-1192).
 *
 * Cela arrive dans un run d'agent quand on ne pose que `LD_LIBRARY_PATH` : le conteneur n'a ni
 * `/etc/fonts` ni `/usr/share/fonts`, et `FONTCONFIG_FILE` manque. On mesure donc, sur une page
 * vide, la largeur d'un texte en `sans-serif` : elle vaut 0 sans police locale.
 */
export default async function globalSetup() {
  const browser = await chromium.launch()
  let width: number
  try {
    const page = await browser.newPage()
    width = await page.evaluate(() => {
      const context = document.createElement('canvas').getContext('2d')
      // Pas de canvas 2D (jamais vu) : NaN, que le test `=== 0` laisse passer. Exprès : on ne
      // bloque que le cas connu (aucune police), pas un navigateur qu'on ne sait pas mesurer.
      if (!context) return Number.NaN
      context.font = '16px sans-serif'
      return context.measureText('Band Manager').width
    })
  } finally {
    await browser.close()
  }

  if (width === 0) {
    throw new Error(
      [
        'Chromium n’a aucune police locale : un texte en sans-serif mesure 0 px.',
        'Sans police, il ignore la saisie (fill, type, press) : les tests qui remplissent un champ',
        'échouent après 30 s, sans rapport avec le code (BAR-1019).',
        'Dans un run d’agent, chargez les bibliothèques ET les polices de Chromium :',
        '  bash scripts/playwright-userland-deps.sh   # une fois par run (HOME propre au run)',
        '  source ~/.cache/pw-userland/env.sh         # pose LD_LIBRARY_PATH et FONTCONFIG_FILE',
        // Titre exact de la section, apostrophe droite comprise, pour la retrouver par recherche.
        "Voir GUIDE.md, section « Tests E2E (Playwright) dans un run d'agent ».",
      ].join('\n')
    )
  }
}
