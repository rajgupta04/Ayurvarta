# Deploying AyurVarta on AWS EC2 with Docker Compose

This guide deploys the complete **AyurVarta** production stack using the root [docker-compose.yml](docker-compose.yml):

| Container | Role | Internal Network | Host Port(s) |
| :--- | :--- | :--- | :--- |
| `ayurvarta-frontend` | React 19 production bundle + Nginx reverse proxy (`/api/` -> `backend:8000`) | `ayurvarta-network` | `80` (HTTP), `3000` (Alt) |
| `ayurvarta-backend` | FastAPI + Ayurvedic Ontology + RAG (`backend/babayogi`) | `ayurvarta-network` | `8000` (Swagger `/docs` & API) |
| `ayurvarta-mongodb` | MongoDB 7.0 document store (`ayurvarta_mongodb_data` volume) | `ayurvarta-network` | *Not exposed publicly* |

> **Why Nginx `/api/` Proxy?**  
> Browser requests go to `http://<EC2-PUBLIC-IP>/api/...` on the **same origin** as the website—so there are zero CORS errors, zero hardcoded `localhost` URLs, and LLM API keys (`GROQ_API_KEY`, `GEMINI_API_KEY`) stay safely on the server instead of inside the browser JS bundle.

---

## 1. AWS EC2 Sizing & Security Group

- **Recommended Instance:** **`t3.medium`** (2 vCPU, **4 GB RAM**, **25–30 GB gp3** storage) for smooth `npm run build` compilation + steady runtime headroom.
- **Minimum Instance:** **`t3.small`** (2 vCPU, **2 GB RAM**, **20 GB gp3**) with a 2 GB swap file. (`t2.micro` / `t3.micro` 1 GB RAM requires 2–4 GB swap so Webpack does not OOM during `docker compose build`.)
- **Security Group Inbound Rules:**
  - `SSH (22)` -> Your IP
  - `HTTP (80)` -> `0.0.0.0/0`
  - `HTTPS (443)` -> `0.0.0.0/0` *(if adding a domain + SSL later)*
  - *(Optional)* `Custom TCP (3000)` / `Custom TCP (8000)` -> `0.0.0.0/0`

---

## 1.5 Clean Old Tasks, Free Memory & Add Swap (Existing VMs)

If reusing an EC2 VM with old servers or containers running:

```bash
# Stop old containers, process managers, host servers & lingering app tasks (keeps SSH alive)
docker compose down --remove-orphans 2>/dev/null || true
sudo docker ps -q | xargs -r sudo docker stop
pm2 kill 2>/dev/null || true
sudo systemctl stop nginx apache2 mongod redis-server 2>/dev/null || true
pkill -f "node|react-scripts|uvicorn|gunicorn|fastapi|manage.py" 2>/dev/null || true

# Prune old images/build cache & OS caches (add --volumes only if wiping DB too)
sudo docker system prune -af
sudo docker builder prune -af
sudo apt-get autoremove -y && sudo apt-get clean
sudo journalctl --vacuum-time=2d
sudo rm -rf /tmp/* /var/tmp/* ~/.npm ~/.cache/pip

# Drop reclaimable Linux page caches & ensure 2 GB swap exists
sync && echo 3 | sudo tee /proc/sys/vm/drop_caches > /dev/null
if [ -z "$(swapon --show)" ]; then
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
fi

free -h && df -h
```

---

## 2. Install Docker & Docker Compose on Ubuntu EC2

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker

docker --version
docker compose version
```

---

## 3. Copy or Clone the Workspace onto EC2

Make sure your EC2 directory (`~/AyurVarta-SIH_2025`) contains:
- `docker-compose.yml`
- `.env.example`
- `Ayurvarta/` (frontend + docs)
- `backend/babayogi/` (FastAPI + ontology)

**Option A — Clone both repos on EC2** (and copy `docker-compose.yml` + `.env.example`):
```bash
mkdir -p ~/AyurVarta-SIH_2025/backend && cd ~/AyurVarta-SIH_2025
git clone -b raj-test-db https://github.com/rajgupta04/Ayurvarta.git
git clone -b raj-test-db https://github.com/rajgupta04/babayogi.git backend/babayogi
```

**Option B — Upload directly from Windows (`scp`)**:
```powershell
scp -i your-key.pem -r S:\Workplace\AyurVarta-SIH_2025 ubuntu@<EC2-PUBLIC-IP>:~/AyurVarta-SIH_2025
```
*(Exclude `Ayurvarta/frontend/node_modules` and `Ayurvarta/frontend/build` if using `rsync`/`tar` for faster upload—Docker builds cleanly inside Alpine.)*

---

## 4. Configure `.env`

```bash
cd ~/AyurVarta-SIH_2025
cp .env.example .env
```

Edit `.env` and fill in:
1. **`JWT_SECRET`**: Generate a strong secret (`openssl rand -hex 32`).
2. **`GROQ_API_KEY`** (and/or **`GEMINI_API_KEY`**): Used server-side for diet RAG and AI chat.
3. **`MONGODB_URI`**:
   - Leave **blank** (`MONGODB_URI=`) to use the bundled `ayurvarta-mongodb` container automatically with persistent Docker storage.
   - Or paste your **Azure Cosmos DB for MongoDB** / **MongoDB Atlas** URI to store data in your managed cloud cluster instead.

---

## 5. Build, Launch & Verify

```bash
cd ~/AyurVarta-SIH_2025
docker compose up -d --build
```

Check running containers and health:
```bash
docker compose ps
curl -s http://localhost/healthz
curl -s http://localhost/api/health
curl -s http://localhost/api/ready
```

Your app is live at:
- **Website:** `http://<EC2-PUBLIC-IP>/` (and `http://<EC2-PUBLIC-IP>:3000/`)
- **API Health / Readiness:** `http://<EC2-PUBLIC-IP>/api/health` and `http://<EC2-PUBLIC-IP>/api/ready`
- **API Swagger Docs:** `http://<EC2-PUBLIC-IP>:8000/docs`

---

## 6. Day-2 Operations (`git pull` + Rebuild)

```bash
# 1. Pull latest code in both repositories (replace raj-test-db with main once merged)
cd ~/AyurVarta-SIH_2025/Ayurvarta && git fetch origin && git checkout raj-test-db && git pull --ff-only origin raj-test-db
cd ~/AyurVarta-SIH_2025/backend/babayogi && git fetch origin && git checkout raj-test-db && git pull --ff-only origin raj-test-db

# 2. Rebuild & restart cleanly
cd ~/AyurVarta-SIH_2025
docker compose up -d --build
docker image prune -f

# 3. Inspect logs or restart/stop
docker compose logs -f backend frontend
docker compose restart
docker compose down    # Preserves ayurvarta_mongodb_data volume
```
