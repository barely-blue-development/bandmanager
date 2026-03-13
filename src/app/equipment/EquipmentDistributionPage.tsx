import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Users2 } from 'lucide-react'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { toast } from '@/hooks/use-toast'
import { listAppUsers, type AppUser } from '@/lib/app-users'
import { listAllEquipment, type Equipment } from '@/lib/equipment'

function groupByStoredAt(rows: Equipment[]) {
  const map = new Map<string, Equipment[]>()
  for (const row of rows) {
    const key = row.stored_at_user_id ?? ''
    const list = map.get(key) ?? []
    list.push(row)
    map.set(key, list)
  }
  return map
}

export function EquipmentDistributionPage() {
  const [isLoading, setIsLoading] = useState(true)
  const [rows, setRows] = useState<Equipment[]>([])
  const [users, setUsers] = useState<AppUser[]>([])

  const usersByEmail = useMemo(() => new Map(users.map((u) => [u.email, u])), [users])
  const groups = useMemo(() => groupByStoredAt(rows), [rows])



  useEffect(() => {
    let cancelled = false
    const loadEffect = async () => {
      try {
        if (!cancelled) setIsLoading(true)
        const [equipment, appUsers] = await Promise.all([listAllEquipment({ includeInactive: false }), listAppUsers()])
        if (cancelled) return
        setRows(equipment)
        setUsers(appUsers)
      } catch (e) {
        if (cancelled) return
        toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }
    void loadEffect()
    return () => {
      cancelled = true
    }
  }, [])

  const sortedKeys = useMemo(() => {
    const keys = Array.from(groups.keys())
    keys.sort((a, b) => {
      if (!a) return 1
      if (!b) return -1
      const an = usersByEmail.get(a)?.name ?? a
      const bn = usersByEmail.get(b)?.name ?? b
      return an.localeCompare(bn)
    })
    return keys
  }, [groups, usersByEmail])

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Qui a quoi chez soi</h1>
          <p className="text-muted-foreground">Répartition du matériel stocké</p>
        </div>
        <Button variant="outline" asChild>
          <Link to="/equipment">Retour</Link>
        </Button>
      </div>

      {isLoading ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">Chargement…</CardContent>
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Users2 className="h-4 w-4" />
              Aucun matériel
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">Ajoutez du matériel pour voir la répartition.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3">
          {sortedKeys.map((key) => {
            const list = groups.get(key) ?? []
            const user = key ? usersByEmail.get(key) : null
            const title = user?.name || key || 'Non assigné'
            return (
              <Card key={key || 'unassigned'} data-testid="equipment-distribution-group">
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    {user?.color && <span className="h-3 w-3 rounded-full" style={{ backgroundColor: user.color }} />}
                    <span>{title}</span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {list.map((row) => (
                    <div key={row.id} className="flex items-center justify-between gap-3">
                      <Link to={`/equipment/${row.id}`} className="truncate font-medium hover:underline">
                        {row.name}
                      </Link>
                      <span className="text-xs text-muted-foreground">{row.owner_type === 'shared' ? 'Groupe' : 'Personnel'}</span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
