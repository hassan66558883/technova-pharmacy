# Guide administrateur — Afrique Pharma ERP

*(النسخة العربية في الأسفل : [دليل المسؤول](#دليل-المسؤول--أفريك فارما))*

## 1. Première mise en service

1. Installer (voir [DEPLOYMENT.md](DEPLOYMENT.md)) et amorcer la base
   (`npm run db:setup` ou la commande Docker équivalente). L'amorçage crée la
   société, l'agence « Siège », les 13 rôles, les permissions, les unités,
   taxes et catégories de base, l'entrepôt principal avec ses zones, la caisse
   et les modes de paiement, le plan comptable minimal, les workflows
   d'approbation et le compte super administrateur (`SEED_ADMIN_EMAIL`).
2. Se connecter avec le super administrateur, **changer son mot de passe** et
   **activer la vérification en deux étapes** (Mon profil).
3. **Société** : nom, raison sociale, code société (préfixe des numéros de
   documents, par défaut `MED`), devise (XAF/USD/EUR/CNY), coordonnées,
   numéro fiscal, registre du commerce, autorisation de distribution, logo.
   Créer les agences.
4. **Paramètres** : vérifier les onglets Général, Ventes (taxe, validité des
   devis, échéance, contrôle de crédit, livraisons partielles, remise
   maximale), Stock (stock négatif, alerte expiration, durée de vie minimale
   vendable, retours et réceptions en quarantaine, rotation lente, seuil
   d'approbation des ajustements), Approvisionnement (seuil d'approbation
   finance, comparaison de devis obligatoire, méthode de répartition des
   frais), Finance (avances, seuil d'autorisation des paiements, exercice,
   tolérance d'échéance), Notifications, Sécurité.
5. **Entrepôts** : compléter l'entrepôt principal (adresse, responsable), créer
   les autres, générer les emplacements et imprimer leurs étiquettes.
6. **Catalogue** : catégories, marques, fabricants, unités, taxes ; puis
   importer les produits (Administration → Importation de données → modèle
   Excel → validation → prévisualisation → confirmation).
7. **Clients et fournisseurs** : importer de même, puis affecter les
   commerciaux aux clients.
8. **Stock initial** : importer le fichier de stock initial (produit, entrepôt,
   lot, expiration, quantité, coût) ou le saisir dans Stock → Stock initial.
   Chaque ligne crée un lot et un mouvement « stock initial ».
9. **Finance** : caisses, comptes bancaires avec solde d'ouverture, modes de
   paiement (le Mobile Money se configure avec le nom du fournisseur et ses
   paramètres, rien n'est codé en dur), taux de change.
10. **Utilisateurs** : un compte nommé par personne, avec un ou plusieurs
    rôles et l'agence / l'entrepôt par défaut. Exiger le changement de mot de
    passe à la première connexion.

## 2. Rôles et permissions

Treize rôles livrés : Super Administrateur, Directeur Général, Responsable
Finance, Comptable, Responsable Commercial, Commercial, Responsable
Approvisionnement, Responsable Entrepôt, Magasinier, Responsable Logistique,
Chauffeur, Responsable Conformité, Utilisateur Client. Chaque rôle est un jeu
de permissions `module.action` (voir, créer, modifier, supprimer, approuver,
rejeter, annuler, exporter, imprimer, plus ajuster, transférer, réceptionner,
libérer, bloquer, comptabiliser, gérer). Dans **Rôles et permissions** :
cocher/décocher par module, créer des rôles personnalisés. Le rôle Super
Administrateur ne se modifie pas ; les rôles système ne se suppriment pas. Un
changement de permission prend effet à la requête suivante de l'utilisateur.

Séparation des tâches intégrée : personne n'approuve sa propre demande
(ajustement, bon de commande, paiement, dépense, crédit) ; la libération d'un
lot bloqué exige la permission qualité.

## 3. Comptes

- **Créer** : nom, courriel, téléphone, langue, agence, rôles, mot de passe
  temporaire avec changement obligatoire.
- **Désactiver** : ferme immédiatement toutes les sessions. **Réactiver**
  remet les compteurs d'échec à zéro.
- **Réinitialiser le mot de passe** ou **le second facteur** d'un
  collaborateur qui a perdu son téléphone (audité).
- Après cinq échecs, un compte se verrouille quinze minutes
  (`MAX_LOGIN_ATTEMPTS`, `LOGIN_LOCKOUT_MINUTES`).
- **Compte portail client** : depuis la fiche client → Accès portail ; le
  compte n'accède qu'à ce client.

## 4. Workflows d'approbation

Approbations → Workflows : par type de document (demande d'achat, bon de
commande, vente à crédit, ajustement de stock, paiement, dépense…), une
chaîne d'étapes (rôle ou permission, montant minimal) et un seuil de
déclenchement. Les seuils de montant des Paramètres (approbation finance des
commandes, autorisation des paiements, ajustements) restent la règle de base
des modules ; les workflows ajoutent des étapes au-dessus.

## 5. Journal d'audit

Administration → Journal d'audit : qui, quoi, quand, d'où (adresse IP,
session), avec les anciennes et nouvelles valeurs. Filtres par action, module,
période, texte. Le journal est **en ajout seul** et **chaîné par hachage** : le
bandeau « Chaîne intacte » recalcule la chaîne ; une altération, même faite
directement dans la base, désigne la position rompue. Aucun utilisateur ne
peut le modifier ; il n'y a pas d'écran pour cela.

## 6. Sauvegardes et système

Administration → Système et sauvegardes : dernière sauvegarde vérifiée, échecs
de la semaine, rétention, intégrité de la chaîne d'audit, liste des sauvegardes
avec téléchargement. Une sauvegarde est faite chaque nuit à 02:00 et peut être
lancée à la main. Elle n'est **vérifiée** qu'après relecture du fichier et
contrôle de son empreinte. Copier les fichiers hors du serveur ; tester une
restauration chaque trimestre ([BACKUP.md](BACKUP.md)).

## 7. Tâches planifiées

| Heure | Tâche |
|---|---|
| 01:15 | Expiration des lots, alertes stock faible / rupture / expiration |
| 01:30 | Factures clients échues |
| 01:35 | Factures fournisseurs échues |
| 01:45 | Expiration des permis, assurances et visites techniques |
| 02:00 | Sauvegarde de la base ; documents réglementaires expirants |

Chaque passe peut être relancée à la main depuis l'écran concerné (Expiration
→ Rafraîchir, Réglementation → Rafraîchir, Système → Sauvegarder maintenant).

## 8. Notifications

Paramètres → Notifications : activer stock faible, expiration, factures
impayées, délai d'alerte des documents réglementaires, et les canaux courriel
et SMS (nécessitent `SMTP_*` et `SMS_*` dans `.env`). Les notifications
internes sont toujours créées ; les envois externes sont des copies et leur
échec n'empêche rien.

## 9. Importation de données

Administration → Importation de données. Types : produits, clients,
fournisseurs, prix, stock initial. Télécharger le modèle Excel (avec la
feuille Instructions et les codes existants), remplir, déposer le fichier
(CSV ou Excel), lire la **prévisualisation** (chaque ligne : valide, erreur
avec le champ fautif, doublon), corriger le fichier ou cocher « ignorer les
lignes invalides », confirmer. Rien n'est écrit avant la confirmation ; rien
d'invalide n'est jamais importé en silence.

## 10. Numérotation

`MED-DEV-2026-000001` (devis), `BCF` (bon de commande), `CMD` (commande
client), `FAC` (facture), `BL` (bon de livraison), `REG` (réception), `RET`
(retour client), `RTF` (retour fournisseur), `PAY` (paiement), `REC` (reçu),
`AV` (avoir), `DA` (demande d'achat), `DP` (demande de prix), `IMP`
(importation), `TRF` (transfert), `AJU` (ajustement), `INV` (inventaire),
`DEP` (dépense), `FRF` (facture fournisseur), `ECR` (écriture), `CLI`, `FRN`,
`PRD`, `VIS` (visite), `RAP` (rappel), `APP` (approbation). Les numéros sont
générés par le serveur, uniques par société et par année ; un document annulé
garde son numéro.

## 11. Multi-devises

Devises : XAF (tenue des comptes par défaut), USD, EUR, CNY. Paramètres →
Taux de change : un taux par devise et date de validité. Chaque commande,
dossier d'importation, facture fournisseur et paiement conserve le taux
appliqué ; ajouter un taux ne modifie jamais un document existant.

## 12. Dépannage

- **« Serveur injoignable »** : l'API est arrêtée ou le proxy ne la joint pas ;
  `docker compose logs api`, `GET /api/v1/ready`.
- **L'API refuse de démarrer** : lire le contrôle préalable (secret par
  défaut, base injoignable, migration non appliquée, extension manquante,
  dossier de sauvegarde non inscriptible).
- **Un utilisateur ne voit pas un écran** : vérifier ses rôles ; le menu ne
  montre que ce qui est permis.
- **Un lot ne se vend pas** : son statut n'est pas « libéré », ou il expire
  avant la durée de vie minimale vendable (Paramètres → Stock).
- **Un ajustement / un paiement reste en attente** : il dépasse un seuil et
  attend l'approbation (boîte Approbations).

---

# دليل المسؤول — أفريك فارما

## 1. التشغيل الأول

1. التثبيت (انظر DEPLOYMENT.md) وتهيئة القاعدة. تنشئ التهيئة الشركة، فرع
   «المقر»، الأدوار الثلاثة عشر، الصلاحيات، الوحدات والضرائب والفئات
   الأساسية، المستودع الرئيسي بمناطقه، الصندوق وطرق الدفع، دليل الحسابات
   الأدنى، مسارات الموافقة، وحساب المشرف العام.
2. تسجيل الدخول بالمشرف العام، **تغيير كلمة المرور** و**تفعيل التحقق
   بخطوتين**.
3. **الشركة**: الاسم، الاسم القانوني، رمز الشركة (بادئة أرقام المستندات،
   افتراضياً `MED`)، العملة، بيانات الاتصال، الرقم الضريبي، السجل التجاري،
   ترخيص التوزيع، الشعار. إنشاء الفروع.
4. **الإعدادات**: مراجعة تبويبات عام، المبيعات، المخزون، المشتريات، المالية،
   الإشعارات، الأمان.
5. **المستودعات**: إكمال المستودع الرئيسي، إنشاء غيره، توليد المواقع وطباعة
   ملصقاتها.
6. **الكتالوج**: الفئات، العلامات، المصنّعون، الوحدات، الضرائب؛ ثم استيراد
   المنتجات (الإدارة ← استيراد البيانات ← نموذج Excel ← تحقق ← معاينة ←
   تأكيد).
7. **العملاء والموردون**: الاستيراد بالطريقة نفسها، ثم ربط المندوبين
   بالعملاء.
8. **المخزون الأولي**: استيراد ملف المخزون الأولي أو إدخاله من المخزون ←
   المخزون الأولي. كل سطر ينشئ دفعة وحركة «مخزون أولي».
9. **المالية**: الصناديق، الحسابات البنكية برصيد افتتاحي، طرق الدفع (يُهيَّأ
   Mobile Money باسم المزود ومعاييره، لا شيء مكتوب في الشيفرة)، أسعار
   الصرف.
10. **المستخدمون**: حساب باسم لكل شخص، بدور أو أكثر والفرع/المستودع
    الافتراضي، مع إلزام تغيير كلمة المرور عند أول دخول.

## 2. الأدوار والصلاحيات

ثلاثة عشر دوراً مُسلَّمة. كل دور مجموعة صلاحيات `module.action`. في **الأدوار
والصلاحيات**: تحديد/إلغاء تحديد حسب الوحدة، إنشاء أدوار مخصصة. دور المشرف
العام لا يُعدَّل؛ أدوار النظام لا تُحذف. يسري تغيير الصلاحية عند الطلب التالي
للمستخدم. فصل المهام مدمج: لا أحد يوافق على طلبه هو.

## 3. الحسابات

الإنشاء، التعطيل (يغلق كل الجلسات فوراً)، إعادة التفعيل، إعادة تعيين كلمة
المرور أو العامل الثاني (مدقَّق). بعد خمس محاولات فاشلة يُقفل الحساب خمس عشرة
دقيقة. **حساب بوابة العميل** من بطاقة العميل ← الوصول إلى البوابة.

## 4. مسارات الموافقة

الموافقات ← المسارات: لكل نوع مستند سلسلة خطوات (دور أو صلاحية، مبلغ أدنى)
وحدّ تشغيل. تبقى حدود المبالغ في الإعدادات القاعدة الأساسية للوحدات.

## 5. سجل التدقيق

من، ماذا، متى، من أين، مع القيم السابقة والجديدة. السجل **بالإضافة فقط**
و**متسلسل بالتجزئة**: شارة «السلسلة سليمة» تعيد حساب السلسلة؛ أي تلاعب، حتى
مباشرة في القاعدة، يُشير إلى الموضع المكسور. لا يستطيع أي مستخدم تعديله.

## 6. النسخ الاحتياطي والنظام

آخر نسخة متحقق منها، إخفاقات الأسبوع، الاحتفاظ، سلامة سلسلة التدقيق، قائمة
النسخ مع التنزيل. تُؤخذ نسخة كل ليلة في 02:00 ويمكن تشغيلها يدوياً. لا تُعتبر
**متحقق منها** إلا بعد إعادة قراءة الملف والتحقق من بصمته. انسخ الملفات خارج
الخادم واختبر الاستعادة كل ربع سنة (BACKUP.md).

## 7. المهام المجدولة

01:15 انتهاء الدفعات والتنبيهات · 01:30 فواتير العملاء المتأخرة · 01:35
فواتير الموردين المتأخرة · 01:45 انتهاء الرخص والتأمينات والفحوص · 02:00
النسخ الاحتياطي والمستندات التنظيمية. يمكن إعادة تشغيل كل مهمة يدوياً من
شاشتها.

## 8. الإشعارات

الإعدادات ← الإشعارات: المخزون المنخفض، الانتهاء، الفواتير غير المدفوعة، مهلة
تنبيه المستندات التنظيمية، وقناتا البريد الإلكتروني وSMS (تتطلبان `SMTP_*`
و`SMS_*` في `.env`).

## 9. استيراد البيانات

الأنواع: المنتجات، العملاء، الموردون، الأسعار، المخزون الأولي. تنزيل النموذج،
التعبئة، إيداع الملف (CSV أو Excel)، قراءة **المعاينة** (كل سطر: صالح، خطأ
مع الحقل المعني، مكرر)، التصحيح أو تحديد «تجاهل الأسطر غير الصالحة»،
التأكيد. لا يُكتب شيء قبل التأكيد؛ لا يُستورد أي شيء غير صالح بصمت.

## 10. الترقيم

`MED-DEV-2026-000001` (عرض سعر)، `BCF` (أمر شراء)، `CMD` (طلبية)، `FAC`
(فاتورة)، `BL` (سند تسليم)، `REG` (استلام)، `RET` (مرتجع عميل)، `RTF` (مرتجع
مورد)، `PAY` (دفعة)، `REC` (إيصال)، `AV` (إشعار دائن)، `DA`، `DP`، `IMP`،
`TRF`، `AJU`، `INV`، `DEP`، `FRF`، `ECR`، `CLI`، `FRN`، `PRD`، `VIS`، `RAP`،
`APP`. تُولَّد الأرقام على الخادم، فريدة لكل شركة وسنة؛ المستند الملغى يحتفظ
برقمه.

## 11. تعدد العملات

XAF (مسك الحسابات افتراضياً)، USD، EUR، CNY. الإعدادات ← أسعار الصرف: سعر
لكل عملة وتاريخ سريان. يحتفظ كل مستند بالسعر المطبَّق؛ إضافة سعر لا تعدّل أي
مستند قائم.

## 12. استكشاف الأخطاء

**«تعذر الوصول إلى الخادم»**: الـ API متوقفة أو الوكيل لا يصلها. **الـ API
ترفض البدء**: اقرأ الفحص المسبق. **مستخدم لا يرى شاشة**: راجع أدواره. **دفعة
لا تُباع**: حالتها ليست «مُفرج عنها» أو تنتهي قبل الحد الأدنى للصلاحية.
**تسوية/دفعة معلّقة**: تتجاوز حداً وتنتظر الموافقة.
