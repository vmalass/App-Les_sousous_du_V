# Les sousous du V

Album de pièces de 1 € et 2 €, installable sur iPhone (PWA). On scanne une pièce, l'app propose les 5 pièces du catalogue les plus ressemblantes et on valide. La photo prise n'est jamais enregistrée ni envoyée : tout le calcul se fait sur le téléphone.

Statut : **prototype**. Le catalogue couvre toutes les pièces de 1 € et 2 € de la zone euro (faces nationales et 2 € commémoratives), d'après le site de la BCE.

## Installer sur iPhone

1. Ouvrir l'adresse GitHub Pages du dépôt dans **Safari**.
2. Bouton Partager → « Sur l'écran d'accueil ».
3. Ouvrir l'app depuis l'écran d'accueil, aller dans « Scanner » et autoriser la caméra.

La première ouverture télécharge le modèle de reconnaissance (environ 14 Mo) et les empreintes du catalogue (environ 7 Mo) ; ensuite la reconnaissance fonctionne hors ligne. Les photos de l'album s'affichent depuis le site de la BCE et restent en cache une fois vues. Les mises à jour arrivent à la prochaine ouverture avec internet.

## Fonctionnement

- **Scanner une pièce** : caméra avec un cercle guide, puis 5 propositions.
- **Photo de plusieurs pièces** : une photo d'une dizaine de pièces posées sur un fond uni, **légèrement espacées**. Chaque pièce est détectée, identifiée, puis confirmée dans une liste.
- **Album** : filtres par pays, valeur, type (courante / commémorative), possédée / manquante, recherche par thème.
- **Réglages** : export / import de l'album (fichier JSON) et mesures du prototype.

Reconnaissance : détection des disques par analyse de couleur et de contours (`js/detect-core.js`), puis comparaison d'empreintes calculées par MobileNet v2 (TensorFlow.js) avec celles des photos du catalogue, indexées en 8 rotations.

## Catalogue et publication

Le catalogue n'est pas stocké dans le dépôt. À chaque modification de `main`, et le 1er de chaque mois, GitHub Actions (`.github/workflows/pages.yml`) :

1. lit la liste des pièces sur le site de la BCE (`tools/build-catalogue.mjs`) ;
2. télécharge chaque photo et calcule ses empreintes (`tools/embed.mjs`) ;
3. publie l'app sur GitHub Pages avec `catalogue.json` et `embeddings.bin`.

Les nouvelles pièces commémoratives arrivent donc toutes seules chaque mois.

## Critère de validation du prototype

Sur 50 pièces réelles : la bonne pièce doit figurer dans les 5 propositions pour au moins 45 d'entre elles. Les compteurs sont dans Réglages → Mesures du prototype.

## Coût

Nul : dépôt public et GitHub Pages gratuits, aucun serveur, aucune API payante, pas de compte développeur Apple.

## Crédits et licences

- Liste des pièces et photos : site de la Banque centrale européenne. Les photos ne sont pas copiées dans ce dépôt : l'app les affiche depuis le site de la BCE. Usage personnel.
- TensorFlow.js et le modèle MobileNet v2 (`lib/`, `model/`) : Google, licence Apache 2.0.
