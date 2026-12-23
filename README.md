# MultiInterview — MVP de développement

MultiInterview est une application web multilingue (français, anglais, arabe) pour préparer et évaluer des entretiens en présentiel ou à distance. Le projet est préparé pour un frontend statique sur Vercel, une API Node/Express sur Render et PostgreSQL sur Neon.

## Fonctionnalités de cette version

- Tableau de bord de recrutement et classement local des candidats (des données de démonstration sont présentes).
- Création d'une grille de 1 à 40 questions en français, anglais ou arabe.
- Extraction de texte depuis les CV PDF textuels et DOCX via l'API, et chargement local des TXT.
- Génération de questions par IA si `OPENAI_API_KEY` est configurée; sinon une génération de secours fondée sur des règles est utilisée.
- Enregistrement audio dans le navigateur avec consentement explicite, minuteur et transcription vocale lorsque Web Speech est disponible.
- Proposition de note sur 20 par API. Avec une clé IA, l'évaluation est sémantique mais doit être vérifiée; sans clé, la méthode de secours est une heuristique très limitée, pas une correction fiable.
- Appel vidéo/audio intégré pour deux participants via WebRTC et Socket.IO. Les flux média sont pair-à-pair; le serveur ne stocke pas les vidéos.
- Sauvegarde des candidats, entretiens, réponses, scores et confirmation de consentement dans PostgreSQL si la base est configurée.
- Export CSV des résultats locaux.

## Démarrage local

Prérequis : Node.js 20 ou plus et une base PostgreSQL (Neon pour le déploiement).

```bash
cd backend
cp .env.example .env
npm install
npm start
```

Configurez `DATABASE_URL` dans `backend/.env`, puis exécutez `backend/schema.sql` dans l'éditeur SQL Neon. Le contrôle de santé est disponible à `http://localhost:10000/health`.

Pour le frontend, servez le dossier `frontend` avec un serveur HTTP local ou hébergez-le sur Vercel. Évitez d'ouvrir directement `index.html` en `file://`, car micro, caméra et appels réseau sont soumis aux restrictions du navigateur. Dans l'interface, indiquez l'URL publique de l'API Render dans le champ **API Render** et cliquez **Enregistrer**. Cette URL est conservée dans le stockage local de ce navigateur.

## Déploiement

### 1. Neon — PostgreSQL
1. Créez un projet sur https://neon.tech/.
2. Dans SQL Editor, exécutez tout `backend/schema.sql`.
3. Copiez la chaîne de connexion PostgreSQL (avec SSL) pour l'étape Render.

### 2. Render — backend
1. Créez un Web Service depuis le dépôt GitHub.
2. `Root Directory`: `backend`
3. `Build Command`: `npm install`
4. `Start Command`: `npm start`
5. Variables d'environnement :
   - `DATABASE_URL` : chaîne Neon
   - `FRONTEND_ORIGIN` : URL Vercel exacte, par exemple `https://multiinterview-xxx.vercel.app`
   - `OPENAI_API_KEY` : facultatif, mais nécessaire à la génération IA et à l'évaluation sémantique
   - `OPENAI_MODEL` : facultatif, par défaut `gpt-4o-mini`
6. Déployez puis vérifiez `/health`.

### 3. Vercel — frontend
1. Poussez le dossier du projet vers un dépôt GitHub.
2. Importez ce dépôt dans https://vercel.com/.
3. `Root Directory`: `frontend`; framework `Other`; aucun build command; output directory `.`.
4. Déployez. Dans le champ **API Render**, saisissez l'URL Render et enregistrez-la.
5. Si vous changez de domaine frontend, mettez à jour `FRONTEND_ORIGIN` sur Render.

## Appel vidéo intégré

- Le recruteur et le candidat doivent ouvrir l'application, sélectionner le même code de salle et rejoindre l'appel.
- Le navigateur doit être en HTTPS et l'utilisateur doit autoriser la caméra et le microphone.
- Le serveur utilise STUN public pour tenter d'établir la connexion directe. Pour un fonctionnement fiable derrière certains pare-feu/NAT, configurez un serveur TURN (par exemple un service TURN géré) et ajoutez ses identifiants dans `rtcConfig` de `frontend/online.js`.
- La salle limite actuellement l'appel à deux participants. Il s'agit d'une salle WebRTC simple, pas d'un système de visioconférence à grande échelle.

## Important avant une ouverture publique réelle

**Ce dépôt est un MVP de développement et ne doit pas être utilisé pour traiter des CV réels en production tant que les protections suivantes ne sont pas mises en place :**

1. Authentification et autorisation avec rôles recruteur/candidat, sessions sécurisées et protection des endpoints. L'API actuelle ne possède pas encore de véritable système de comptes.
2. Stockage privé des CV et audios, chiffrement, URLs signées, durée de conservation, suppression/export des données et journal d'accès. Les audios de cette version restent dans le navigateur et ne sont pas envoyés à la base.
3. Vérification légale et information claire sur l'enregistrement, notamment au regard des règles marocaines applicables aux données personnelles et à l'enregistrement des candidats.
4. Validation par un recruteur de chaque note suggérée. La version sans clé IA utilise une heuristique peu fiable; elle ne doit pas être présentée comme une correction exacte ni servir à rejeter automatiquement un candidat.
5. Tests de sécurité, limites de débit, surveillance, sauvegardes et gestion d'incidents. Le endpoint d'extraction de CV limite la taille du fichier à 8 Mo.
6. Pour les entretiens en ligne, un mécanisme d'invitation à usage unique et un contrôle de l'identité des participants doivent être ajoutés avant une utilisation réelle.

## Structure

- `frontend/index.html`, `styles.css`, `app.js`, `online.js` : interface, entretien, audio, configuration API et signalisation WebRTC.
- `backend/server.js` : API Express, extraction PDF/DOCX, génération de questions, suggestion de notation et signalisation Socket.IO.
- `backend/schema.sql` : schéma PostgreSQL.
- `backend/.env.example` : variables d'environnement à configurer.

## Calcul du pourcentage

La note sur 20 est convertie en pourcentage par `moyenne des notes × 5`. Le classement est un outil d'aide à la décision; le recruteur doit examiner les réponses et le contexte avant toute décision.
