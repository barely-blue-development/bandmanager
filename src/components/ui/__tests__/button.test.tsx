// BAR-504 : l'espace entre l'icône et le libellé d'un bouton vient du `gap` de `buttonVariants`
// (8 px, 6 px en `sm`, valeurs du shadcn d'origine), plus d'une marge posée sur l'icône.
// Règle et inventaire : document `spec` de BAR-504 (Susan).
import { render, screen } from '@testing-library/react'
import { Plus } from 'lucide-react'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { Button } from '../button'

describe('Button : espace entre l’icône et le libellé (BAR-504)', () => {
  it('8 px (gap-2) en taille par défaut et en lg', () => {
    render(
      <>
        <Button>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Ajouter
        </Button>
        <Button size="lg">Envoyer</Button>
      </>
    )
    expect(screen.getByRole('button', { name: 'Ajouter' })).toHaveClass('gap-2')
    expect(screen.getByRole('button', { name: 'Envoyer' })).toHaveClass('gap-2')
  })

  it('6 px (gap-1.5) en sm, sans le gap-2 de la base : sinon l’ordre de la feuille CSS déciderait', () => {
    render(
      <Button size="sm">
        <Plus className="h-4 w-4" aria-hidden="true" />
        Ajouter
      </Button>
    )
    const button = screen.getByRole('button', { name: 'Ajouter' })
    expect(button).toHaveClass('gap-1.5')
    expect(button).not.toHaveClass('gap-2')
  })

  it('un gap passé en className remplace celui de la variante (bouton empilé de BallotInputs)', () => {
    render(<Button className="flex-col gap-1 sm:flex-row sm:gap-2">Pour</Button>)
    const button = screen.getByRole('button', { name: 'Pour' })
    expect(button).toHaveClass('gap-1', 'sm:gap-2')
    expect(button).not.toHaveClass('gap-2')
  })

  it('asChild : le lien reçoit le gap du bouton', () => {
    render(
      <Button asChild variant="outline" size="sm">
        <a href="https://drive.google.com/">Ouvrir dans Drive</a>
      </Button>
    )
    const link = screen.getByRole('link', { name: 'Ouvrir dans Drive' })
    expect(link).toHaveClass('gap-1.5')
    expect(link).not.toHaveClass('gap-2')
  })
})

// Règle d'usage n° 1 de la spec : une icône enfant de Button ne porte jamais de marge
// horizontale, sinon l'espace double (gap + marge, 16 px). Contrôle statique de tout `src`.
// Hors champ : les marges posées sur le bouton lui-même (`-ml-2` des « Retour »), une icône
// enveloppée dans un autre élément et `ml-auto` / `mr-auto` (alignement, pas espacement).
const BUTTONS = new Set(['Button', 'AlertDialogAction', 'AlertDialogCancel'])
const HORIZONTAL_MARGIN = /(?:^|[\s'"`:{])(-?m[lrsex]?-(?!auto\b)[\w.[\]/-]+)/

type JsxNode = ts.JsxElement | ts.JsxSelfClosingElement
const isJsxNode = (n: ts.Node): n is JsxNode => ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)
const openingOf = (n: JsxNode) => (ts.isJsxElement(n) ? n.openingElement : n)
const tagOf = (n: JsxNode) => openingOf(n).tagName.getText()
const attributeOf = (n: JsxNode, name: string) =>
  openingOf(n).attributes.properties.find(
    (a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === name
  )

/** Éléments enfants au sens flex : fragments, ternaires et `&&` dépliés. */
function flexChildren(nodes: readonly ts.Node[]): JsxNode[] {
  return nodes.flatMap((n): JsxNode[] => {
    if (isJsxNode(n)) return [n]
    if (ts.isJsxFragment(n)) return flexChildren(n.children)
    if (ts.isJsxExpression(n)) return n.expression ? flexChildren([n.expression]) : []
    if (ts.isParenthesizedExpression(n)) return flexChildren([n.expression])
    if (ts.isConditionalExpression(n)) return flexChildren([n.whenTrue, n.whenFalse])
    if (ts.isBinaryExpression(n)) return flexChildren([n.left, n.right])
    return []
  })
}

function iconMarginViolations(fileName: string, text: string): string[] {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const lucide = new Set<string>()
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue
    const bindings = st.importClause?.namedBindings
    if (st.moduleSpecifier.text === 'lucide-react' && bindings && ts.isNamedImports(bindings)) {
      for (const el of bindings.elements) lucide.add(el.name.text)
    }
  }
  const isIcon = (n: JsxNode) => lucide.has(tagOf(n)) || tagOf(n) === 'svg' || /Icon$/.test(tagOf(n))

  const violations: string[] = []
  const visit = (node: ts.Node) => {
    if (isJsxNode(node) && BUTTONS.has(tagOf(node))) {
      let children = flexChildren(ts.isJsxElement(node) ? node.children : [])
      if (attributeOf(node, 'asChild')) {
        children = children.flatMap((c) => (ts.isJsxElement(c) ? flexChildren(c.children) : []))
      }
      for (const icon of children.filter(isIcon)) {
        const margin = attributeOf(icon, 'className')?.initializer?.getText().match(HORIZONTAL_MARGIN)
        if (margin) {
          const line = sf.getLineAndCharacterOfPosition(icon.getStart()).line + 1
          violations.push(`${relative(process.cwd(), fileName)}:${line} <${tagOf(icon)}> ${margin[1]}`)
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return violations
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(path)
    return entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx') ? [path] : []
  })
}

describe('Règle : aucune marge horizontale sur une icône enfant de Button (BAR-504)', () => {
  it('le contrôle repère la marge (fragment, ternaire, asChild, variante) et ignore les cas hors champ', () => {
    const exemple = [
      "import { Loader2, Plus } from 'lucide-react'",
      'export const A = () => <Button><Plus className="mr-2 h-4 w-4" />Ajouter</Button>',
      'export const B = (p: { busy: boolean }) => <Button>{p.busy ? <><Loader2 className="h-4 w-4 sm:ml-1" /></> : null}Envoyer</Button>',
      'export const C = () => <Button asChild><a href="#"><svg className="me-2 h-4 w-4" />Drive</a></Button>',
      'export const D = () => <AlertDialogAction><Plus className={cn("h-4 w-4", "-mr-1")} />Valider</AlertDialogAction>',
      'export const E = () => <Button className="-ml-2"><Plus className="h-4 w-4" />Retour</Button>',
      'export const F = () => <Button className="w-full">Menu<ChevronIcon className="ml-auto h-4 w-4" /></Button>',
      'export const G = () => <div><Plus className="mr-2 h-4 w-4" />Hors bouton</div>',
    ].join('\n')
    expect(iconMarginViolations('exemple.tsx', exemple)).toEqual([
      'exemple.tsx:2 <Plus> mr-2',
      'exemple.tsx:3 <Loader2> ml-1',
      'exemple.tsx:4 <svg> me-2',
      'exemple.tsx:5 <Plus> -mr-1',
    ])
  })

  it('aucune icône de bouton de l’application ne porte de marge horizontale', () => {
    const files = sourceFiles(join(process.cwd(), 'src'))
    expect(files.length).toBeGreaterThan(100)
    expect(files.flatMap((f) => iconMarginViolations(f, readFileSync(f, 'utf8')))).toEqual([])
  })
})
