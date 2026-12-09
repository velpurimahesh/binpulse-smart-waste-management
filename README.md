# BinPulse — Smart Waste Management

![BinPulse logo](docs/images/logo.png)

BinPulse is a smart waste management web app with two portals:

- **Resident portal** — view live bin fill levels, report issues, request pickups
- **Control room portal** — live dashboard, zone-wise collection dispatch, analytics, reports queue

Complaints can include **photo, video and GPS location** as evidence, and each issue gets a grievance reference number.

## Tech stack

React · Vite · Tailwind CSS · Recharts · Lucide icons

Bin fill levels are simulated from per-bin fill rates and the time since last collection (acts like a live IoT sensor feed). Data is saved in the browser (localStorage).

## Run locally

```bash
npm install
npm run dev
```

Then open the URL shown in the terminal (usually http://localhost:5173).

## Screenshots

| Resident portal | Control room |
|---|---|
| ![Resident](docs/images/resident-portal.png) | ![Control room](docs/images/app-overview.png) |

## Project documentation

![Methodology](docs/images/methodology.png)
![Architecture](docs/images/architecture.png)
![Use case](docs/images/usecase-diagram.png)

## Author

Velpuri Mahesh Babu — B.Tech CSE, AITS Tirupati
