# Héberger le serveur de jeu sans frais (centaines de joueurs)

Le socket par défaut est le Durable Object Cloudflare (`wss://mmorpg-socket.sitizstorm.workers.dev`) : rien à
installer, mais son plan gratuit facture chaque message entrant (100 000 requêtes/jour, remise à zéro à 00:00 UTC).
Pour faire jouer des centaines de joueurs en continu, on lance le **serveur Node** du dépôt (`server/`, même moteur
de jeu) sur une machine gratuite. Le client et le pipeline des bots se branchent dessus par deux variables de dépôt :
aucun changement de code.

| Solution | Coût | Capacité | À fournir |
|---|---|---|---|
| Cloudflare Durable Object (défaut) | 0 € | bornée par 100 000 requêtes/jour | rien |
| **VM Oracle Cloud « Always Free »** | 0 € | 10 To de sortie par mois, 24 h/24 | compte Oracle (carte bancaire pour la vérification), nom DuckDNS |
| NAS ou PC + Cloudflare Tunnel | 0 € + un domaine | celle de la machine et du débit montant | un domaine géré par Cloudflare |

Chiffres relus le 2026-12-12 sur les pages officielles (Oracle : 2 OCPU et 12 Go Arm « Always Free », sortie
« First 10 TB / Month : Free » ; Cloudflare Tunnel : « Available on all plans », WebSocket pris en charge). Ces offres
changent sans préavis : Cloudflare reste le repli, il suffit de retirer les deux variables.

## L'image du serveur

`server/Dockerfile` construit une image de ~240 Mo (amd64 et arm64), exécutée sans droits root. Le workflow
`.github/workflows/server-image.yml` la publie sur `ghcr.io/stxtxm/mmorpg-server:latest` à chaque changement du
serveur sur `master`, après l'avoir démarrée et interrogée sur `/health` : une image qui ne démarre pas ou ne
s'arrête pas proprement n'est jamais publiée (jamais non plus depuis une PR).

- `DATA_DIR=/data` (volume) : profils des joueurs et monde des bots. Sans ce volume, la progression est perdue
  au redémarrage.
- `BOTS_IN_GAME` (0 à 500) : bots habitants simulés par le serveur. `MAX_PLAYERS` : plafond de connexions.
- `GET /health` et `GET /bots/report` sur le même port que le WebSocket (2567 dans le conteneur).

Si `docker compose pull` répond `denied`, le paquet est resté privé : le passer en public une fois (GitHub →
Packages → `mmorpg-server` → Package settings → Change visibility), ou construire l'image sur la machine :
`docker build -t ghcr.io/stxtxm/mmorpg-server:latest -f server/Dockerfile https://github.com/stxtxm/mmorpg.git#master`.

## VM Oracle Cloud « Always Free » (recommandé)

1. **Compte** : <https://www.oracle.com/cloud/free/>. Une carte bancaire réelle est demandée pour la vérification ;
   la région choisie à l'inscription est définitive (les ressources gratuites n'existent que dans celle-ci).
2. **Instance** : Compute → Instances → Create instance. Image Ubuntu, forme `VM.Standard.A1.Flex` avec **1 OCPU et
   2 Go**, adresse IPv4 publique, ta clé SSH. En cas d'erreur « Out of host capacity », réessayer plus tard ou
   prendre `VM.Standard.E2.1.Micro`.
   Pourquoi une petite forme : Oracle peut reprendre une VM dont le CPU, le réseau **et** la mémoire restent tous
   sous 20 % pendant 7 jours ; sur 2 Go, le système et le serveur dépassent 20 % de mémoire.
3. **Ports** : dans le réseau de l'instance (VCN → Security List → Ingress Rules), autoriser TCP 80 et 443 depuis
   `0.0.0.0/0`. Les images Ubuntu d'Oracle filtrent aussi en local ; si les ports restent fermés :
   ```
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
   sudo netfilter-persistent save
   ```
4. **Nom d'hôte** : sur <https://www.duckdns.org>, créer un sous-domaine (ex. `monjeu`) qui pointe sur l'IP
   publique de la VM. Une page HTTPS n'accepte qu'un socket `wss` : il faut donc un nom et un certificat.
5. **Docker** : `curl -fsSL https://get.docker.com | sudo sh && sudo usermod -aG docker $USER` (puis se reconnecter).
6. **Lancement** :
   ```
   mkdir -p ~/mmorpg && cd ~/mmorpg
   curl -fsSLO https://raw.githubusercontent.com/stxtxm/mmorpg/master/deploy/compose.yml
   printf 'GAME_HOST=monjeu.duckdns.org\nBOTS_IN_GAME=12\n' > .env
   docker compose --profile tls up -d
   curl https://monjeu.duckdns.org/health        # {"ok":true,...}
   ```
   Caddy obtient et renouvelle seul le certificat Let's Encrypt, et relaie le WebSocket vers le serveur.
7. **Brancher le jeu** : GitHub → Settings → Secrets and variables → Actions → *Variables* :
   - `VITE_WS_URL` = `wss://monjeu.duckdns.org` (lue par `pages.yml` au build du client) ;
   - `BOTS_REPORT_URL` = `https://monjeu.duckdns.org/bots/report` (lue par `bots.yml`).

   Puis relancer le workflow **Pages** (Actions → Pages → Run workflow). Les clients déjà ouverts se mettent à jour
   seuls (PWA).
8. **Mises à jour automatiques** (`crontab -e`) :
   ```
   */15 * * * * cd ~/mmorpg && docker compose --profile tls pull -q game && docker compose --profile tls up -d game
   ```
   Au redémarrage, le serveur écrit les profils puis les joueurs se reconnectent seuls et retrouvent leur progression.
9. **Sauvegarde** des profils :
   `docker run --rm -v mmorpg_game-data:/data -v "$PWD":/out alpine tar czf /out/mmorpg-data.tgz -C /data .`

**Retour à Cloudflare** : supprimer les deux variables et relancer Pages. Les profils des deux serveurs sont
distincts (pas de migration).

## NAS ou PC à domicile + Cloudflare Tunnel

Aucun port à ouvrir sur la box, mais Cloudflare exige un domaine géré chez lui pour publier le tunnel.

1. Tableau de bord Cloudflare → Zero Trust → Networks → Tunnels → créer un tunnel, copier son jeton.
2. Dans le tunnel, ajouter un nom public (ex. `jeu.mondomaine.fr`) vers le service `http://game:2567`.
3. Sur la machine (Docker installé) :
   ```
   mkdir -p ~/mmorpg && cd ~/mmorpg
   curl -fsSLO https://raw.githubusercontent.com/stxtxm/mmorpg/master/deploy/compose.yml
   printf 'TUNNEL_TOKEN=<jeton>\nBOTS_IN_GAME=12\n' > .env       # jamais dans le dépôt
   docker compose --profile tunnel up -d
   ```
4. Variables de dépôt comme ci-dessus, avec `wss://jeu.mondomaine.fr` et `https://jeu.mondomaine.fr/bots/report`.

Limites : débit montant du foyer (compter ~20 Mbit/s pour 300 joueurs), coupures de courant ou de box.

## Non vérifié

- Aucune inscription Oracle réelle n'a été faite : disponibilité par région, pare-feu par défaut de l'image et
  puissance d'un OCPU Ampere sont à constater sur place.
- Le profil `tunnel` n'a pas été essayé avec un vrai tunnel. Vérifié en local : le profil `tls`, l'image, la
  restauration d'un profil de joueur après arrêt (`SIGTERM`) et redémarrage du conteneur sur le même volume.
