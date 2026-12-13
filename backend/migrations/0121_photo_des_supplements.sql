-- Photo d'un supplément (boisson, accompagnement, épice…), montrée en petit dans la fiche du plat
-- (demande de Rachade, 13 déc. 2026). Vide : pas de photo. Migration additive.
ALTER TABLE "Addon" ADD COLUMN "imageUrl" TEXT;
