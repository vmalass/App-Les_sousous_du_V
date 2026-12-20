# Les sousous du V

Album de pièces de 1 € et 2 €, installable sur iPhone (PWA). On scanne une pièce, l'app propose les 5 pièces du catalogue les plus ressemblantes et on valide. La photo prise n'est jamais enregistrée ni envoyée : tout le calcul se fait sur le téléphone.

Statut : **prototype**. Le catalogue ne contient que 18 pièces françaises, pour mesurer la fiabilité de la reconnaissance avant de construire le catalogue complet.

## Installer sur iPhone

1. Ouvrir l'adresse GitHub Pages du dépôt dans **Safari**.
2. Bouton Partager → « Sur l'écran d'accueil ».
3. Ouvrir l'app depuis l'écran d'accueil, aller dans « Scanner » et autoriser la caméra.

La première ouverture télécharge le modèle de reconnaissance (environ 14 Mo) et analyse les photos du catalogue ; ensuite l'app fonctionne hors ligne. Les mises à jour arrivent à la prochaine ouverture avec internet.

## Fonctionnement

- **Scanner une pièce** : caméra avec un cercle guide, puis 5 propositions.
- **Photo de plusieurs pièces** : une photo d'une dizaine de pièces posées sur un fond uni, **légèrement espacées**. Chaque pièce est détectée, identifiée, puis confirmée dans une liste.
- **Album** : filtres par pays, valeur, type (courante / commémorative), possédée / manquante, recherche par thème.
- **Réglages** : export / import de l'album (fichier JSON) et mesures du prototype.

Reconnaissance : détection des disques par analyse de couleur et de contours (`js/vision.js`), puis comparaison d'empreintes calculées par MobileNet v2 (TensorFlow.js) avec celles des photos du catalogue, indexées en 8 rotations.

## Critère de validation du prototype

Sur 50 pièces réelles : la bonne pièce doit figurer dans les 5 propositions pour au moins 45 d'entre elles. Les compteurs sont dans Réglages → Mesures du prototype.

## Coût

Nul : dépôt public et GitHub Pages gratuits, aucun serveur, aucune API payante, pas de compte développeur Apple.

## Crédits et licences

- Photos du catalogue : Wikimedia Commons, chargées depuis leur site d'origine (elles ne sont pas copiées dans ce dépôt). Auteur et licence affichés sur la fiche de chaque pièce et listés dans `catalogue.json`.
- TensorFlow.js et le modèle MobileNet v2 (`lib/`, `model/`) : Google, licence Apache 2.0.
