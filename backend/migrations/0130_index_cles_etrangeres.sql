-- Index sur des clés étrangères lues souvent et jamais indexées (revue du 24 décembre 2026). Migration additive :
-- des index seulement, aucune table reconstruite, aucune donnée touchée. OrderRefund.orderId n'en a pas besoin :
-- c'est sa clé primaire (déjà indexée).
--
-- À LIRE AVANT D'ÉCRIRE UNE MIGRATION QUI RECONSTRUIT UNE TABLE (CREATE ..._new, recopie, DROP TABLE, RENAME) :
-- ne jamais faire DROP TABLE sur une table PARENTE tant que des tables enfants la référencent avec ON DELETE CASCADE
-- (ou SET NULL). Sur D1, PRAGMA foreign_keys reste actif et « defer_foreign_keys » ne fait que reporter la
-- vérification : le DROP TABLE de la parente vaut un DELETE de toutes ses lignes, qui efface (ou vide) en cascade
-- les lignes des enfants. La migration 0119 (lignes ~78-81) ne s'en est sortie que parce que les tables du live
-- étaient vides. Pour rendre une colonne facultative sur une table qui a des enfants en cascade : ajouter une
-- nouvelle colonne (ALTER TABLE ADD COLUMN), ou reconstruire aussi les enfants dans le bon ordre après avoir
-- vérifié en local (npm test) qu'aucune ligne enfant ne disparaît.
CREATE INDEX IF NOT EXISTS "CashCollection_driverId_idx" ON "CashCollection"("driverId");
CREATE INDEX IF NOT EXISTS "RestaurantSettlement_restaurantId_idx" ON "RestaurantSettlement"("restaurantId");
CREATE INDEX IF NOT EXISTS "OrderItem_menuItemId_idx" ON "OrderItem"("menuItemId");
CREATE INDEX IF NOT EXISTS "DriverIssue_driverId_idx" ON "DriverIssue"("driverId");
