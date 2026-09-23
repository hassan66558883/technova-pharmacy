-- QR d'enregistrement produit (§43) : un jeton opaque par produit, imprimé en QR,
-- qui ouvre la page publique de vérification. Les produits existants en reçoivent un.
ALTER TABLE "products" ADD COLUMN "qr_token" UUID NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX "products_qr_token_key" ON "products"("qr_token");
