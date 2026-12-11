-- Tablette d'avis : posée à la sortie du restaurant, ouverte sur un lien secret (Restaurant.feedbackToken). Le client
-- note le goût, la rapidité, l'accueil et la propreté (1 à 5) et peut laisser un commentaire. Avis vus seulement par le
-- restaurant et Zedeka. Migration additive : une colonne, une table et son index.
ALTER TABLE "Restaurant" ADD COLUMN "feedbackToken" TEXT;
CREATE UNIQUE INDEX "Restaurant_feedbackToken_key" ON "Restaurant"("feedbackToken");
CREATE TABLE "RestaurantFeedback" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "restaurantId" TEXT NOT NULL,
    "taste" INTEGER NOT NULL,
    "speed" INTEGER NOT NULL,
    "welcome" INTEGER NOT NULL,
    "cleanliness" INTEGER NOT NULL,
    "comment" TEXT,
    "name" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RestaurantFeedback_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "RestaurantFeedback_restaurantId_createdAt_idx" ON "RestaurantFeedback"("restaurantId", "createdAt");
