import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus, Users, Pencil, Trash2 } from 'lucide-react'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/hooks/use-toast'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { createContact, deleteContact, listContacts, updateContact, type Contact } from '@/lib/contacts'
import { ContactFormDialog } from './ContactFormDialog'
import type { ContactFormValues } from '@/lib/validators'

function displayName(c: Contact) {
  const name = [c.first_name, c.last_name].filter(Boolean).join(' ')
  return name || c.email || 'Contact'
}

export function ContactsPage() {
  const [contacts, setContacts] = useState<Contact[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 250)

  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [editing, setEditing] = useState<Contact | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const load = async () => {
    try {
      setIsLoading(true)
      const rows = await listContacts({ search: debouncedSearch })
      setContacts(rows)
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch])

  const submitContact = async (values: ContactFormValues) => {
    setIsSaving(true)
    try {
      if (editing) {
        await updateContact(editing.id, values)
        toast({ title: 'Contact mis à jour' })
        setEditing(null)
      } else {
        await createContact(values)
        toast({ title: 'Contact créé' })
        setIsCreateOpen(false)
      }
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSaving(false)
    }
  }

  const onDelete = async (contact: Contact) => {
    if (!window.confirm(`Supprimer le contact “${displayName(contact)}” ?`)) return
    try {
      await deleteContact(contact.id)
      toast({ title: 'Contact supprimé' })
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const empty = useMemo(() => !isLoading && contacts.length === 0, [contacts.length, isLoading])

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Contacts</h1>
          <p className="text-muted-foreground">Programmateurs, organisateurs, etc.</p>
        </div>
        <Button onClick={() => setIsCreateOpen(true)} data-testid="contact-add">
          <Plus className="mr-2 h-4 w-4" />
          Ajouter
        </Button>
      </div>

      <Input
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Rechercher par nom ou email…"
        data-testid="contact-search"
      />

      {isLoading ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">Chargement…</CardContent>
        </Card>
      ) : empty ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Users className="h-4 w-4" />
              Aucun contact
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">Ajoutez des programmateurs, organisateurs et autres contacts.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3">
          {contacts.map((c) => (
            <Card key={c.id} data-testid="contact-card">
              <CardContent className="flex items-start justify-between gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <Link to={`/contacts/${c.id}`} className="truncate font-semibold hover:underline">
                    {displayName(c)}
                  </Link>
                  <p className="truncate text-sm text-muted-foreground">{c.role || c.email || '—'}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button variant="outline" size="icon" onClick={() => setEditing(c)} aria-label="Modifier">
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button variant="outline" size="icon" onClick={() => void onDelete(c)} aria-label="Supprimer">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <ContactFormDialog
        open={isCreateOpen}
        onOpenChange={setIsCreateOpen}
        onSubmit={submitContact}
        isSubmitting={isSaving}
      />

      <ContactFormDialog
        open={!!editing}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
        initial={editing ?? undefined}
        onSubmit={submitContact}
        isSubmitting={isSaving}
      />
    </div>
  )
}
