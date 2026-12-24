-- Empreinte SHA-256 de l'APK des applications internes : l'agent la vérifie (avec le nom du paquet) avant
-- toute installation silencieuse. Colonne ajoutée, aucune donnée modifiée.
ALTER TABLE apps ADD COLUMN sha256 TEXT;
