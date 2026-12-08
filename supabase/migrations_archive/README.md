# Archive des migrations (avant BAR-70)

Ces fichiers sont l'ancien historique (`00001` → `20261204190918_bar6_securite_rls`).
Ils **ne sont plus rejoués** : la CLI Supabase ne lit que `supabase/migrations/`.

Pourquoi : ils échouaient sur une base vierge (`uuid = text` dès
`20260127_0001`, `get_user_email()` appelée en `0002` avant sa définition en
`0003`, versions en double comme `20260310_0001`/`20260506_0001`) et ne
décrivaient pas toute la prod (`publications*`, `setlists`, `songs`,
`custom_dictionary`, `app_settings`, `contact_roles`, `app_users.color`…).

L'état de la prod après `bar6` est désormais porté par
`supabase/migrations/20261204190919_baseline_prod.sql` (empreinte identique à la
prod, voir `src/test/rls/bar70_baseline.test.ts`).

On les garde pour l'historique et parce que les tests BAR-6/51/68 rejouent
encore `20261204190918_bar6_securite_rls.sql` (et son rollback) sur leur réplique
PGlite. Ne pas modifier, ne pas en ajouter.
