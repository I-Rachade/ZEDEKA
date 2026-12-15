-- Rubrique de suppléments montrée en un seul bouton dans la fiche du plat (ex. « Jus naturel · 800 FCFA »), qui
-- ouvre ensuite le choix (ananas, goyave, mangue…). Réglé pour toute la rubrique : chaque supplément en garde une copie.
-- Migration additive : une colonne, false pour tous les suppléments existants (affichage inchangé).
ALTER TABLE "Addon" ADD COLUMN "folded" BOOLEAN NOT NULL DEFAULT false;
