# Générateurs de documents

Les deux livrables de `docs/` se régénèrent depuis les sources du dépôt :

| Fichier produit | Générateur | Source |
|---|---|---|
| `docs/AfriquePharma-Guide-Utilisateur.pdf` | `python scripts/docs/build-guide.py` | partie française de `docs/USER_GUIDE.md` |
| `docs/AfriquePharma-Presentation.pptx` | `node scripts/docs/build-deck.mjs` | le script lui-même (textes des diapositives) |

Prérequis : Python 3 avec `reportlab` (`pip install reportlab`) et les polices
Arial de Windows ; Node 24 avec `pptxgenjs`, `sharp`, `react`, `react-dom` et
`react-icons` (`npm install --no-save pptxgenjs sharp react react-dom react-icons`
depuis un dossier de travail, hors de l'espace de travail npm).
