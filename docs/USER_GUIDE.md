# Guide utilisateur — Afrique Pharma ERP

*(La version arabe suit la version française : [النسخة العربية](#دليل-المستخدم--أفريك فارما))*

## 1. Se connecter

Ouvrez l'adresse fournie par votre administrateur, saisissez votre adresse
courriel et votre mot de passe. Si la vérification en deux étapes est activée
sur votre compte, saisissez ensuite le code à six chiffres de votre application
d'authentification (ou un code de secours).

- **Langue** : le sélecteur en haut à droite bascule entre Français et
  العربية. Le choix est enregistré dans votre profil et l'interface passe en
  droite-à-gauche en arabe, sans perdre ce que vous étiez en train de saisir.
- **Mot de passe oublié** : lien sous le formulaire ; un lien de
  réinitialisation valable 30 minutes vous est envoyé.
- **Mon profil** (menu sous votre nom) : changer le mot de passe, activer la
  vérification en deux étapes (scanner le QR avec Google Authenticator ou
  équivalent, conserver les dix codes de secours), voir et révoquer vos
  sessions, choisir votre langue.

Vous ne voyez dans le menu que les écrans que votre rôle vous autorise ; un
écran absent n'est pas une panne, c'est une permission que vous n'avez pas.

## 2. Tableau de bord

Quatre blocs : **Ventes** (jour, mois, année, panier moyen, retours, remises),
**Stock** (valeur, stock faible, ruptures, expirés, ≤ 30 / 60 / 90 jours,
rotation lente), **Finances** (créances, échues, dettes, caisse, banque,
encaissements, factures impayées), **Opérations** (commandes fournisseurs et
clients en attente, livraisons, approbations, transferts, retours). Chaque
carte est un lien vers l'écran qui l'explique. La cloche en haut liste vos
notifications (stock faible, expiration, approbation à donner, facture
impayée, paiement reçu, document réglementaire qui expire).

## 3. Catalogue

- **Produits** : code généré `MED-PRD-AAAA-000001`, code-barres, nom et
  dénomination générique, marque, catégorie, fabricant, forme, dosage,
  conditionnement, prix d'achat et de vente, seuils (minimum, maximum,
  réapprovisionnement), taxe, numéro d'enregistrement, conservation et
  température. La fiche a trois onglets : Fiche, **Stock et lots** (par
  entrepôt, lot par lot), Historique. Le bouton **Étiquette** imprime le
  code-barres et le QR du produit. **Export CSV / Excel** en haut de la liste.
- **QR d'enregistrement** : chaque produit reçoit à sa création un QR qui ouvre
  une page publique de vérification (nom, fabricant, distributeur, numéro et
  statut d'enregistrement, sans prix ni stock). Sur la fiche : copier le lien,
  ouvrir la page, télécharger le QR pour l'imprimer sur l'emballage.
- **Catégories** (arborescentes), **Marques**, **Fabricants**, et l'onglet
  **Unités et taxes**.

## 4. Fournisseurs et clients

- **Fournisseurs** : fiche, contacts, documents (contrat, licence, certificat
  avec date d'expiration : un badge signale ceux qui expirent), historique des
  commandes et lots reçus, performance (délais, taux de rejet qualité).
- **Clients** : type (pharmacie, hôpital, clinique, ONG, administration,
  grossiste…), autorisation d'exercer, **limite de crédit**, échéance, remise,
  vente à crédit autorisée ou non, commercial rattaché, contacts, adresses de
  livraison, solde et disponible, historique (commandes, factures, avoirs,
  retours), accès portail. Un commercial ne voit que ses propres clients.

## 5. Entrepôts et stock

- **Entrepôts** : zones (réception, standard, froid, quarantaine, endommagés,
  expirés, expédition), emplacements rayon/étagère/casier avec étiquettes
  Code 128 à imprimer.
- **Stock** : quantités en main, réservées et disponibles par produit et
  entrepôt, filtres stock faible / rupture, valeur.
- **Lots** : chaque lot porte son numéro, sa date d'expiration et son statut
  qualité (reçu, quarantaine, contrôle, **libéré**, bloqué, expiré, rappelé,
  détruit). Seul un lot libéré et suffisamment loin de sa date d'expiration
  peut être vendu.
- **Mouvements** : le journal de tout ce qui entre et sort (réception, vente,
  retour, transfert, ajustement, dommage, expiration, rappel, inventaire,
  stock initial), avec l'utilisateur, le lot, le coût et le document d'origine.
  Il ne peut pas être modifié.
- **Transferts** entre entrepôts : brouillon → approbation → expédition →
  réception (les écarts sont notés).
- **Ajustements** : toujours avec un motif ; au-delà d'un seuil de valeur, ils
  attendent l'approbation du responsable entrepôt.
- **Inventaires** : comptage ligne par ligne, écarts en couleur, l'approbation
  génère l'ajustement.
- **Expiration** : quatre cartes (expiré, ≤ 30, ≤ 60, ≤ 90 jours). La passe de
  nuit marque les lots périmés et envoie les alertes.
- **Stock initial** : saisie des quantités de départ par produit, lot et
  entrepôt lors de la mise en service.

## 6. Approvisionnement

Demande d'achat → approbation → demandes de prix aux fournisseurs et
**comparatif** → bon de commande (multi-devises, taux de change conservé ;
au-delà d'un seuil, validation de la finance) → envoi → **réception** (les
lots sont créés en quarantaine) → **contrôle qualité** ligne par ligne
(libérer, rejeter avec motif) → stock vendable. La facture fournisseur est
créée à la réception. **Importations** : dossier avec proforma, facture
commerciale, packing list, connaissement, conteneur, ports, dates, frais
(fret, assurance, douane, dédouanement, transport, autres) et **coût rendu**
réparti sur les produits. **Retours fournisseurs** : demande, approbation,
expédition, clôture avec l'avoir du fournisseur.

## 7. Ventes

Devis → commande → **contrôle de crédit** (une commande à crédit qui dépasse
la limite attend la validation du responsable) → **réservation FEFO** (le
système réserve automatiquement les lots qui expirent en premier, jamais un
lot bloqué, rappelé, expiré ou en quarantaine) → préparation → livraison →
**facture** → paiement. La facture émise ne se modifie plus : on l'annule et
on en refait une. Les **avoirs** s'imputent sur les factures. Les **retours
clients** entrent toujours en quarantaine, passent au contrôle qualité, puis
sont libérés ou bloqués ; un avoir peut être généré. **Tarifs** : listes de
prix par client et promotions datées.

**Espace commercial** (menu Mon espace, conçu pour le téléphone) : visites du
jour à terminer avec position GPS, commandes du jour, ventes du mois et
objectif, encaissements, meilleurs clients, prospects à convertir,
commissions.

## 8. Livraisons

Bon de livraison créé depuis une commande réservée (livraison partielle
possible, le reste reste réservé), affectation chauffeur et véhicule, liste
de préparation, liste d'emballage, expédition (c'est là que le stock sort),
**preuve de livraison** (nom du réceptionnaire, signature à l'écran, photo,
position, commentaire), échec avec motif (la marchandise revient en stock).
**Tournée** : l'écran du chauffeur sur téléphone. Le QR du bon de livraison
permet au client de vérifier la livraison sans compte.

## 9. Finance

- **Créances** : par client, balance âgée (0–30, 31–60, 61–90, + 90 jours),
  retards, **relevé de compte** imprimable.
- **Dettes** : par fournisseur, échéancier, factures fournisseurs.
- **Paiements** : encaissements imputés facture par facture (jamais plus que
  le solde ; le reste devient une avance si le paramètre l'autorise), reçu
  imprimable ; décaissements fournisseurs (au-delà d'un seuil, autorisation du
  responsable finance) ; annulation qui garde l'historique.
- **Caisse et banque** : soldes, mouvements, dépôts, retraits, transferts,
  rapprochement bancaire.
- **Dépenses** : catégorie, justificatif, approbation, paiement.
- **Comptabilité** : plan comptable, journaux, écritures générées
  automatiquement à partir des factures, paiements, réceptions, dépenses et
  ajustements (chacune renvoie à son document), grand livre, balance,
  résultat.

## 10. Réglementation

Documents (autorisations, enregistrements produits, licences, certificats,
documents fabricants et d'importation) avec expiration et alertes ; **statut
de conformité** par produit ; **rappels de produits** : les lots concernés
sont bloqués immédiatement, les clients qui les ont reçus sont listés,
la récupération est suivie jusqu'au rapport de clôture.

## 11. Approbations

La boîte **Approbations** rassemble tout ce qui attend votre décision :
demandes d'achat, bons de commande, ventes à crédit, ajustements de stock,
paiements, dépenses. Approuver ou rejeter avec un commentaire ; on ne peut
jamais approuver sa propre demande.

## 12. Rapports

Ventes (journalières, mensuelles, par produit, client, commercial, catégorie,
entrepôt), stocks (état, valorisation, mouvements, lots, expiration, faible,
rotation lente, dormant, rotation), finance (créances, dettes, aging,
encaissements, dépenses, résultat, trésorerie, marge), achats (commandes,
fournisseurs, produits achetés, performance). Chaque rapport a des filtres
(période, entrepôt, client, fournisseur, produit), un graphique, et les
boutons **Export CSV**, **Export Excel**, **Imprimer**.

## 13. Documents imprimés

Devis, bons de commande, commandes clients, factures, reçus, bons de
livraison, bons de réception, avoirs, documents de retour, relevés de compte
et rapports s'impriment depuis leur fiche, en français ou en arabe selon la
langue active, avec l'en-tête et le logo de la société. Utilisez « Enregistrer
en PDF » de votre navigateur pour obtenir un PDF.

## 14. Portail client

Un client disposant d'un compte se connecte avec la même adresse et voit son
espace : solde et disponible, catalogue avec ses prix, panier et envoi d'une
commande, suivi de ses commandes et livraisons, factures et relevé.

## 15. Application mobile

Afrique Pharma est installable sur téléphone (« Installer » proposé par le
navigateur). Les écrans Vente, Clients, Produits, Stock, Livraison et Espace
commercial sont conçus pour le téléphone. Le bouton **Scanner** lit un
code-barres produit ou le QR d'une livraison avec l'appareil photo.

---

# دليل المستخدم — أفريك فارما

## 1. تسجيل الدخول

افتح العنوان الذي زوّدك به المسؤول، أدخل بريدك الإلكتروني وكلمة المرور. إذا
كان التحقق بخطوتين مفعّلاً على حسابك، أدخل بعد ذلك الرمز المكوّن من ستة أرقام
من تطبيق المصادقة (أو رمزاً احتياطياً).

- **اللغة**: المحدد في أعلى الشاشة يبدّل بين Français و العربية. يُحفظ
  الاختيار في ملفك الشخصي وتنتقل الواجهة إلى اليمين-إلى-اليسار دون فقدان ما
  كنت تكتبه.
- **نسيت كلمة المرور**: رابط أسفل النموذج؛ يُرسل إليك رابط إعادة تعيين صالح
  لمدة 30 دقيقة.
- **ملفي الشخصي** (القائمة تحت اسمك): تغيير كلمة المرور، تفعيل التحقق بخطوتين
  (مسح رمز QR بتطبيق Google Authenticator أو ما يعادله، والاحتفاظ بالرموز
  الاحتياطية العشرة)، عرض جلساتك وإلغاؤها، اختيار لغتك.

لا ترى في القائمة إلا الشاشات التي يسمح بها دورك؛ الشاشة الغائبة ليست عطلاً بل
صلاحية لا تملكها.

## 2. لوحة القيادة

أربع كتل: **المبيعات** (اليوم، الشهر، السنة، متوسط الطلبية، المرتجعات،
الخصومات)، **المخزون** (القيمة، المخزون المنخفض، النفاد، المنتهي، ≤ 30 / 60 /
90 يوماً، بطء الدوران)، **المالية** (الذمم، المتأخرة، الديون، الصندوق، البنك،
التحصيلات، الفواتير غير المدفوعة)، **العمليات** (أوامر الموردين وطلبيات
العملاء المعلّقة، التسليمات، الموافقات، التحويلات، المرتجعات). كل بطاقة رابط
إلى الشاشة التي تشرحها. الجرس في الأعلى يعرض إشعاراتك.

## 3. الكتالوج

- **المنتجات**: رمز مولَّد `MED-PRD-AAAA-000001`، الباركود، الاسم والاسم
  العلمي، العلامة، الفئة، المصنّع، الشكل، الجرعة، التعبئة، سعر الشراء والبيع،
  الحدود (الأدنى، الأقصى، إعادة الطلب)، الضريبة، رقم التسجيل، شروط الحفظ
  ودرجة الحرارة. للبطاقة ثلاث علامات تبويب: البطاقة، **المخزون والدفعات**،
  السجل. زر **الملصق** يطبع الباركود ورمز QR. **تصدير CSV / Excel** أعلى القائمة.
- **رمز QR للتسجيل**: يحصل كل منتج عند إنشائه على رمز QR يفتح صفحة تحقق عامة
  (الاسم، المصنّع، الموزّع، رقم التسجيل وحالته، دون سعر أو مخزون). من البطاقة:
  نسخ الرابط، فتح الصفحة، تنزيل الرمز لطباعته على العبوة.
- **الفئات** (شجرية)، **العلامات التجارية**، **المصنّعون**، وتبويب
  **الوحدات والضرائب**.

## 4. الموردون والعملاء

- **الموردون**: البطاقة، جهات الاتصال، المستندات (عقد، ترخيص، شهادة مع تاريخ
  انتهاء: شارة تنبّه إلى ما ينتهي)، سجل الطلبيات والدفعات المستلمة، الأداء.
- **العملاء**: النوع (صيدلية، مستشفى، عيادة، منظمة، إدارة، تاجر جملة…)، رخصة
  المزاولة، **حد الائتمان**، الأجل، الخصم، البيع بالائتمان مسموح أم لا،
  المندوب المرتبط، جهات الاتصال، عناوين التسليم، الرصيد والمتاح، السجل،
  الوصول إلى البوابة. لا يرى المندوب إلا عملاءه.

## 5. المستودعات والمخزون

- **المستودعات**: مناطق (استلام، قياسي، بارد، حجر، تالف، منتهي، شحن)،
  مواقع رف/رفّ فرعي/خانة مع ملصقات Code 128 للطباعة.
- **المخزون**: الكميات المتوفرة والمحجوزة والمتاحة حسب المنتج والمستودع،
  مرشحات منخفض / نفاد، القيمة.
- **الدفعات**: لكل دفعة رقمها وتاريخ انتهائها وحالة الجودة (مستلمة، حجر،
  مراقبة، **مُفرج عنها**، محظورة، منتهية، مسحوبة، متلَفة). لا تُباع إلا دفعة
  مُفرج عنها وبعيدة بما يكفي عن تاريخ انتهائها.
- **الحركات**: سجل كل ما يدخل ويخرج، مع المستخدم والدفعة والتكلفة والمستند
  الأصلي. لا يمكن تعديله.
- **التحويلات** بين المستودعات، **التسويات** (دائماً بسبب؛ فوق حد معين تنتظر
  موافقة مسؤول المستودع)، **الجرد**، **انتهاء الصلاحية** (أربع بطاقات)،
  **المخزون الأولي**.

## 6. المشتريات

طلب شراء → موافقة → طلبات عروض أسعار و**مقارنة** → أمر شراء (متعدد العملات،
سعر الصرف محفوظ؛ فوق حد معين تصادق المالية) → إرسال → **استلام** (تُنشأ
الدفعات في الحجر) → **مراقبة الجودة** سطراً سطراً → مخزون قابل للبيع. تُنشأ
فاتورة المورد عند الاستلام. **الاستيراد**: ملف بمستنداته ورسومه (شحن،
تأمين، جمارك، تخليص، نقل، أخرى) و**التكلفة الواصلة** الموزعة على المنتجات.
**مرتجعات الموردين**.

## 7. المبيعات

عرض سعر → طلبية → **مراقبة الائتمان** → **حجز FEFO** (يحجز النظام تلقائياً
الدفعات التي تنتهي أولاً، وأبداً دفعة محظورة أو مسحوبة أو منتهية أو في
الحجر) → تحضير → تسليم → **فاتورة** → دفع. الفاتورة الصادرة لا تُعدَّل: تُلغى
وتُعاد. **الإشعارات الدائنة** تُطبَّق على الفواتير. **مرتجعات العملاء** تدخل
دائماً إلى الحجر ثم مراقبة الجودة. **التسعير**: قوائم أسعار وعروض ترويجية.

**مساحة المندوب** (قائمة مساحتي، مصممة للهاتف): زيارات اليوم مع الموقع،
طلبيات اليوم، مبيعات الشهر والهدف، التحصيلات، أفضل العملاء، العملاء
المحتملون، العمولات.

## 8. التسليمات

سند تسليم من طلبية محجوزة (تسليم جزئي ممكن)، تعيين السائق والمركبة، قائمة
التحضير، قائمة التعبئة، الشحن (هنا يخرج المخزون)، **إثبات التسليم** (اسم
المستلم، توقيع على الشاشة، صورة، موقع، تعليق)، فشل بسبب. **الجولة**: شاشة
السائق على الهاتف. رمز QR على سند التسليم يتيح للعميل التحقق دون حساب.

## 9. المالية

**الذمم** (حسب العميل، أعمار الديون، التأخيرات، **كشف حساب** للطباعة)،
**الديون** (حسب المورد، جدول الاستحقاق)، **المدفوعات** (تحصيلات مطبَّقة
فاتورة بفاتورة — أبداً أكثر من الرصيد — إيصال للطباعة؛ مدفوعات للموردين مع
تفويض فوق حد معين؛ إلغاء يحتفظ بالسجل)، **الصندوق والبنك** (الأرصدة،
الحركات، الإيداع، السحب، التحويل، المطابقة البنكية)، **المصروفات**،
**المحاسبة** (دليل الحسابات، اليوميات، قيود مولَّدة تلقائياً من المستندات،
دفتر الأستاذ، الميزان، النتيجة).

## 10. التنظيم

المستندات التنظيمية مع الانتهاء والتنبيهات؛ **حالة الامتثال** لكل منتج؛
**سحب المنتجات**: تُحظر الدفعات فوراً، ويُدرج العملاء الذين استلموها، وتُتابع
الاستعادة حتى تقرير الإغلاق.

## 11. الموافقات

صندوق **الموافقات** يجمع كل ما ينتظر قرارك. الموافقة أو الرفض مع تعليق؛ لا
يمكن أبداً الموافقة على طلبك أنت.

## 12. التقارير

المبيعات، المخزون، المالية، المشتريات: لكل تقرير مرشحات (الفترة، المستودع،
العميل، المورد، المنتج)، رسم بياني، وأزرار **تصدير CSV**، **تصدير Excel**،
**طباعة**.

## 13. المستندات المطبوعة

تُطبع عروض الأسعار وأوامر الشراء والطلبيات والفواتير والإيصالات وسندات
التسليم والاستلام والإشعارات الدائنة ومستندات المرتجع وكشوف الحساب
والتقارير من بطاقتها، بالفرنسية أو بالعربية حسب اللغة النشطة. استخدم «حفظ
بصيغة PDF» في المتصفح للحصول على PDF.

## 14. بوابة العميل

يسجّل العميل الذي يملك حساباً الدخول بالعنوان نفسه ويرى مساحته: الرصيد
والمتاح، الكتالوج بأسعاره، السلة وإرسال طلبية، متابعة طلبياته وتسليماته،
الفواتير وكشف الحساب.

## 15. التطبيق على الهاتف

أفريك فارما قابل للتثبيت على الهاتف («تثبيت» يقترحه المتصفح). شاشات البيع
والعملاء والمنتجات والمخزون والتسليم ومساحة المندوب مصممة للهاتف. زر
**المسح** يقرأ باركود منتج أو رمز QR لتسليم بالكاميرا.
