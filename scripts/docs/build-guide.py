# -*- coding: utf-8 -*-
"""Guide utilisateur TECHNOVA PHARMACY en PDF, construit depuis docs/USER_GUIDE.md (partie française)."""
import re
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    BaseDocTemplate, Frame, KeepTogether, ListFlowable, ListItem, NextPageTemplate, PageBreak,
    PageTemplate, Paragraph, Spacer, Table, TableStyle,
)
from reportlab.platypus.tableofcontents import TableOfContents

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "docs" / "USER_GUIDE.md"
OUT = ROOT / "docs" / "AfriquePharma-Guide-Utilisateur.pdf"

FONTS = Path(r"C:\Windows\Fonts")
pdfmetrics.registerFont(TTFont("Arial", str(FONTS / "arial.ttf")))
pdfmetrics.registerFont(TTFont("Arial-Bold", str(FONTS / "arialbd.ttf")))
pdfmetrics.registerFont(TTFont("Arial-Italic", str(FONTS / "ariali.ttf")))
pdfmetrics.registerFont(TTFont("Arial-BoldItalic", str(FONTS / "arialbi.ttf")))
pdfmetrics.registerFontFamily("Arial", normal="Arial", bold="Arial-Bold", italic="Arial-Italic", boldItalic="Arial-BoldItalic")

BRAND = colors.HexColor("#007f31")
NAVY = colors.HexColor("#07421e")
INK = colors.HexColor("#11221a")
MUTED = colors.HexColor("#4f6458")
ICE = colors.HexColor("#eafaf0")
LINE = colors.HexColor("#dde6e0")
TEAL = colors.HexColor("#22b85f")

PAGE_W, PAGE_H = A4
MARGIN = 20 * mm

styles = {
    "body": ParagraphStyle("body", fontName="Arial", fontSize=10.5, leading=15, textColor=INK, spaceAfter=6, alignment=TA_LEFT),
    "bullet": ParagraphStyle("bullet", fontName="Arial", fontSize=10.5, leading=15, textColor=INK, spaceAfter=3),
    "h1": ParagraphStyle("h1", fontName="Arial-Bold", fontSize=20, leading=26, textColor=NAVY, spaceBefore=6, spaceAfter=10),
    "h2": ParagraphStyle("h2", fontName="Arial-Bold", fontSize=13, leading=18, textColor=BRAND, spaceBefore=12, spaceAfter=5),
    "lead": ParagraphStyle("lead", fontName="Arial", fontSize=11.5, leading=17, textColor=MUTED, spaceAfter=10),
    "cover_title": ParagraphStyle("cover_title", fontName="Arial-Bold", fontSize=34, leading=40, textColor=colors.white),
    "cover_sub": ParagraphStyle("cover_sub", fontName="Arial", fontSize=15, leading=21, textColor=colors.HexColor("#cdf2da")),
    "cover_meta": ParagraphStyle("cover_meta", fontName="Arial", fontSize=10.5, leading=15, textColor=colors.HexColor("#9fe4b8")),
    "toc_title": ParagraphStyle("toc_title", fontName="Arial-Bold", fontSize=20, leading=26, textColor=NAVY, spaceAfter=14),
    "toc1": ParagraphStyle("toc1", fontName="Arial", fontSize=11, leading=18, textColor=INK, leftIndent=0),
    "callout": ParagraphStyle("callout", fontName="Arial", fontSize=10, leading=14.5, textColor=NAVY),
    "cell": ParagraphStyle("cell", fontName="Arial", fontSize=9.5, leading=13, textColor=INK),
    "cell_head": ParagraphStyle("cell_head", fontName="Arial-Bold", fontSize=9.5, leading=13, textColor=colors.white),
}


def inline(md: str) -> str:
    """Le peu de Markdown du guide → balisage Paragraph."""
    # ReportLab ne façonne pas l'arabe : le mot arabe du guide devient son équivalent français.
    text = md.replace("العربية", "arabe").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    text = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", text)
    text = re.sub(r"`(.+?)`", r"<font face='Courier' color='#006629'>\1</font>", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"\*(.+?)\*", r"<i>\1</i>", text)
    return text


def french_part(lines):
    """Uniquement la version française : jusqu'au séparateur qui précède l'arabe."""
    out = []
    for line in lines:
        if line.strip() == "---":
            break
        out.append(line.rstrip("\n"))
    return out


def parse_sections(lines):
    """Sections `## n. Titre` → liste de blocs (paragraphe ou liste)."""
    sections = []
    current = None
    para = []
    bullets = []

    def flush_para():
        nonlocal para
        if para:
            current["blocks"].append(("p", " ".join(s.strip() for s in para)))
            para = []

    def flush_bullets():
        nonlocal bullets
        if bullets:
            current["blocks"].append(("ul", [" ".join(b) for b in bullets]))
            bullets = []

    for line in lines:
        if line.startswith("# ") or line.startswith("*("):
            continue
        if line.startswith("## "):
            if current:
                flush_para(); flush_bullets(); sections.append(current)
            current = {"title": line[3:].strip(), "blocks": []}
            continue
        if current is None:
            continue
        if line.startswith("- "):
            flush_para()
            bullets.append([line[2:].strip()])
        elif line.startswith("  ") and bullets:
            bullets[-1].append(line.strip())
        elif line.strip() == "":
            flush_para(); flush_bullets()
        else:
            flush_bullets()
            para.append(line)
    if current:
        flush_para(); flush_bullets(); sections.append(current)
    return sections


class Guide(BaseDocTemplate):
    def __init__(self, filename, **kw):
        super().__init__(filename, pagesize=A4, leftMargin=MARGIN, rightMargin=MARGIN, topMargin=24 * mm, bottomMargin=20 * mm, **kw)
        frame = Frame(self.leftMargin, self.bottomMargin, self.width, self.height, id="main", leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
        cover = Frame(0, 0, PAGE_W, PAGE_H, id="cover", leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
        self.addPageTemplates([
            PageTemplate(id="Cover", frames=[cover], onPage=self.draw_cover),
            PageTemplate(id="Body", frames=[frame], onPage=self.draw_chrome),
        ])

    def afterFlowable(self, flowable):
        if isinstance(flowable, Paragraph) and flowable.style.name == "h1":
            text = flowable.getPlainText()
            key = "sec-%d" % self.page
            self.canv.bookmarkPage(key)
            self.notify("TOCEntry", (0, text, self.page, key))

    def draw_cover(self, canv, doc):
        canv.saveState()
        canv.setFillColor(NAVY)
        canv.rect(0, 0, PAGE_W, PAGE_H, fill=1, stroke=0)
        canv.setFillColor(BRAND)
        canv.rect(0, PAGE_H * 0.42, PAGE_W, PAGE_H * 0.58, fill=1, stroke=0)
        # Halos discrets, comme le bandeau du tableau de bord.
        canv.setFillColor(colors.HexColor("#009c3c"))
        canv.circle(PAGE_W * 0.85, PAGE_H * 0.88, 95 * mm, fill=1, stroke=0)
        canv.setFillColor(colors.HexColor("#1b8f4a"))
        canv.circle(PAGE_W * 0.92, PAGE_H * 0.95, 55 * mm, fill=1, stroke=0)
        canv.setFillColor(TEAL)
        canv.circle(PAGE_W * 0.12, PAGE_H * 0.44, 28 * mm, fill=1, stroke=0)
        # Logo : l'emblème TECHNOVA PHARMACY sur sa tuile blanche.
        x0, y0 = MARGIN, PAGE_H - 48 * mm
        d = 30 * mm
        canv.setFillColor(colors.white)
        canv.roundRect(x0, y0 - d / 2, d, d, 4 * mm, fill=1, stroke=0)
        canv.drawImage(str(ROOT / "apps" / "web" / "public" / "brand" / "mark.png"), x0, y0 - d / 2, d, d, mask="auto")
        canv.setFillColor(colors.white)
        canv.setFont("Arial-Bold", 15)
        canv.drawString(x0 + d + 6 * mm, y0 - 5, "TECHNOVA PHARMACY")
        canv.restoreState()

    def draw_chrome(self, canv, doc):
        canv.saveState()
        canv.setFont("Arial", 8.5)
        canv.setFillColor(MUTED)
        canv.drawString(MARGIN, PAGE_H - 14 * mm, "TECHNOVA PHARMACY — Guide utilisateur")
        canv.drawRightString(PAGE_W - MARGIN, PAGE_H - 14 * mm, "Version 1.0 · 2026")
        canv.setStrokeColor(LINE)
        canv.setLineWidth(0.6)
        canv.line(MARGIN, PAGE_H - 16 * mm, PAGE_W - MARGIN, PAGE_H - 16 * mm)
        canv.line(MARGIN, 14 * mm, PAGE_W - MARGIN, 14 * mm)
        canv.setFillColor(BRAND)
        canv.setFont("Arial-Bold", 9)
        canv.drawRightString(PAGE_W - MARGIN, 8.5 * mm, "Page %d" % doc.page)
        canv.setFillColor(MUTED)
        canv.setFont("Arial", 8.5)
        canv.drawString(MARGIN, 8.5 * mm, "Distribution médicale et pharmaceutique · Français / العربية".replace(" / العربية", " et arabe"))
        canv.restoreState()


def callout(text):
    inner = Paragraph(text, styles["callout"])
    table = Table([[inner]], colWidths=[PAGE_W - 2 * MARGIN])
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), ICE),
        ("BOX", (0, 0), (-1, -1), 0.8, colors.HexColor("#9fe4b8")),
        ("LEFTPADDING", (0, 0), (-1, -1), 10), ("RIGHTPADDING", (0, 0), (-1, -1), 10),
        ("TOPPADDING", (0, 0), (-1, -1), 8), ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
        ("ROUNDEDCORNERS", [6, 6, 6, 6]),
    ]))
    return table


def grid(rows, widths, header=True):
    data = []
    for i, row in enumerate(rows):
        style = styles["cell_head"] if (header and i == 0) else styles["cell"]
        data.append([Paragraph(c, style) for c in row])
    table = Table(data, colWidths=widths, repeatRows=1 if header else 0)
    ts = [
        ("GRID", (0, 0), (-1, -1), 0.5, LINE),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 6), ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f4f7f5")]),
    ]
    if header:
        ts.append(("BACKGROUND", (0, 0), (-1, 0), BRAND))
    table.setStyle(TableStyle(ts))
    return table


def build():
    lines = french_part(SRC.read_text(encoding="utf-8").splitlines(keepends=True))
    sections = parse_sections(lines)

    story = []
    # Couverture
    story.append(Spacer(1, PAGE_H * 0.30))
    cover_block = [
        Paragraph("Guide utilisateur", styles["cover_title"]),
        Spacer(1, 6),
        Paragraph("Système autonome de gestion d'un distributeur médical et pharmaceutique", styles["cover_sub"]),
        Spacer(1, 18),
        Paragraph("Catalogue · Stock et lots · Approvisionnement · Ventes · Livraisons · Finance · Réglementation · Rapports", styles["cover_meta"]),
        Spacer(1, PAGE_H * 0.22),
        Paragraph("Version 1.0 — septembre 2026 · Interface en français et en arabe", styles["cover_meta"]),
    ]
    for f in cover_block:
        if isinstance(f, Paragraph):
            f_table = Table([[f]], colWidths=[PAGE_W - 2 * MARGIN])
            f_table.setStyle(TableStyle([("LEFTPADDING", (0, 0), (-1, -1), MARGIN), ("RIGHTPADDING", (0, 0), (-1, -1), 0)]))
            story.append(f_table)
        else:
            story.append(f)
    story.append(NextPageTemplate("Body"))
    story.append(PageBreak())

    # Sommaire
    toc = TableOfContents()
    toc.levelStyles = [styles["toc1"]]
    toc.dotsMinLevel = 0
    story.append(Paragraph("Sommaire", styles["toc_title"]))
    story.append(toc)
    story.append(PageBreak())

    # À propos
    story.append(Paragraph("À propos de ce guide", styles["h1"]))
    story.append(Paragraph(
        "TECHNOVA PHARMACY couvre toute la chaîne d'un distributeur médical : du bon de commande fournisseur jusqu'à "
        "l'encaissement client, en passant par la réception en quarantaine, le contrôle qualité, la réservation "
        "des lots qui expirent en premier (FEFO), la livraison avec preuve et la comptabilité générée automatiquement.",
        styles["lead"]))
    story.append(Paragraph(
        "Ce guide décrit chaque écran dans l'ordre du menu. Les mots en <b>gras</b> désignent des boutons ou des "
        "onglets visibles à l'écran. Les codes comme <font face='Courier' color='#006629'>MED-FAC-2026-000001</font> "
        "sont les numéros que le système attribue lui-même aux documents.", styles["body"]))
    story.append(Spacer(1, 6))
    story.append(callout("<b>Trois règles à garder en tête.</b> Le stock ne bouge jamais sans un document (réception, vente, transfert, "
                         "ajustement, retour). Une facture émise ne se modifie plus : elle s'annule et se refait. "
                         "On n'approuve jamais sa propre demande."))
    story.append(Spacer(1, 10))
    story.append(Paragraph("Les rôles", styles["h2"]))
    story.append(grid([
        ["Rôle", "Ce qu'il fait dans Afrique Pharma"],
        ["Super administrateur", "Tout : utilisateurs, rôles, société, paramètres, sauvegardes, journal d'audit."],
        ["Direction générale", "Tableau de bord, rapports, approbations de haut niveau."],
        ["Responsable finance / Comptable", "Créances, dettes, paiements, caisse, banque, dépenses, comptabilité."],
        ["Responsable commercial / Commercial", "Clients, devis, commandes, objectifs, visites, prospects, commissions."],
        ["Responsable achats", "Demandes d'achat, devis fournisseurs, bons de commande, importations."],
        ["Responsable entrepôt / Magasinier", "Réceptions, contrôle qualité, stock, lots, transferts, inventaires."],
        ["Logistique / Chauffeur", "Livraisons, tournées, preuves de livraison, flotte."],
        ["Responsable conformité", "Documents réglementaires, enregistrements, rappels de produits."],
        ["Utilisateur client", "Portail client : catalogue, commandes, livraisons, factures, relevé."],
    ], [58 * mm, PAGE_W - 2 * MARGIN - 58 * mm]))
    story.append(Spacer(1, 10))
    story.append(KeepTogether([Paragraph("Les numéros de documents", styles["h2"]), Paragraph("Chaque document reçoit un numéro unique, continu, jamais réutilisé, de la forme <b>MED-XXX-AAAA-000001</b> :", styles["body"]), grid([
        ["Préfixe", "Document", "Préfixe", "Document"],
        ["PRD", "Produit", "FAC", "Facture client"],
        ["CLI", "Client", "AV", "Avoir"],
        ["FRN", "Fournisseur", "BL", "Bon de livraison"],
        ["DA", "Demande d'achat", "REC", "Reçu de paiement"],
        ["BCF", "Bon de commande fournisseur", "TRF", "Transfert de stock"],
        ["BR", "Bon de réception", "AJ", "Ajustement de stock"],
        ["FRF", "Facture fournisseur", "INV", "Inventaire"],
        ["DEV", "Devis client", "RET", "Retour client"],
        ["CMD", "Commande client", "RAP", "Rappel de produit"],
    ], [22 * mm, 63 * mm, 22 * mm, 63 * mm])]))
    story.append(Spacer(1, 14))

    # Sections du guide
    for index, section in enumerate(sections):
        blocks = [Paragraph(inline(section["title"]), styles["h1"])]
        for kind, content in section["blocks"]:
            if kind == "p":
                blocks.append(Paragraph(inline(content), styles["body"]))
            else:
                items = [ListItem(Paragraph(inline(item), styles["bullet"]), leftIndent=12, value="•") for item in content]
                blocks.append(ListFlowable(items, bulletType="bullet", start="•", leftIndent=12, bulletFontName="Arial", bulletFontSize=10, bulletColor=BRAND))
                blocks.append(Spacer(1, 4))
        story.append(KeepTogether(blocks[:2]))
        story.extend(blocks[2:])
        story.append(Spacer(1, 8))

    # Annexes
    story.append(PageBreak())
    story.append(Paragraph("Annexe A. Raccourcis et gestes utiles", styles["h1"]))
    story.append(grid([
        ["Où", "Quoi"],
        ["Barre du haut", "Cloche des notifications, thème clair ou sombre, langue (Français / arabe), menu du profil."],
        ["Toute liste", "Recherche, filtres, tri par colonne, pagination, <b>Export CSV</b> et <b>Export Excel</b>."],
        ["Toute fiche", "Onglets Fiche / Historique ; boutons d'action selon le statut ; <b>Imprimer</b> pour le document officiel."],
        ["Scanner", "Menu <b>Scanner</b> ou icône caméra : lit un code-barres produit ou le QR d'un bon de livraison."],
        ["Téléphone", "Menu du navigateur → <b>Installer l'application</b> ; les écrans Vente, Stock, Livraison et Mon espace sont adaptés au tactile."],
        ["Hors ligne", "L'application s'ouvre et affiche les derniers écrans consultés ; la saisie reprend dès le retour du réseau."],
    ], [32 * mm, PAGE_W - 2 * MARGIN - 32 * mm]))
    story.append(Spacer(1, 12))
    story.append(Paragraph("Annexe B. Messages fréquents", styles["h1"]))
    story.append(grid([
        ["Message", "Cause et remède"],
        ["Stock insuffisant", "Le disponible (en main moins réservé) du lot ou de l'entrepôt ne couvre pas la quantité. Vérifiez l'onglet Stock et lots du produit, ou libérez une réservation."],
        ["Lot bloqué / en quarantaine", "Le lot n'a pas encore passé le contrôle qualité, ou il est rappelé. Seul un lot <b>libéré</b> se vend."],
        ["Limite de crédit dépassée", "La commande à crédit ferait dépasser le plafond du client. Elle attend la validation du responsable commercial, ou passe en paiement comptant."],
        ["Le paiement dépasse le solde", "On n'impute jamais plus que ce qui reste dû sur une facture. Réduisez le montant ou répartissez-le sur plusieurs factures."],
        ["Approbation requise", "Le montant franchit un seuil défini dans les paramètres. La demande apparaît dans la boîte Approbations du responsable."],
        ["Vous ne pouvez pas approuver votre propre demande", "Règle de séparation des tâches : un autre approbateur doit décider."],
        ["Accès refusé", "Votre rôle ne comporte pas cette permission. Rapprochez-vous de l'administrateur."],
    ], [48 * mm, PAGE_W - 2 * MARGIN - 48 * mm]))
    story.append(Spacer(1, 12))
    story.append(Paragraph("Annexe C. Assistance", styles["h1"]))
    story.append(Paragraph(
        "Pour toute question sur l'utilisation, adressez-vous d'abord au responsable de votre service, puis à "
        "l'administrateur du système. Indiquez l'écran concerné, le numéro du document et l'heure : le journal d'audit "
        "permet de retrouver chaque action.", styles["body"]))

    doc = Guide(str(OUT), title="TECHNOVA PHARMACY — Guide utilisateur", author="Afrique Pharma", subject="Guide utilisateur", lang="fr")
    doc.multiBuild(story)
    print("écrit :", OUT, OUT.stat().st_size, "octets")


if __name__ == "__main__":
    build()
