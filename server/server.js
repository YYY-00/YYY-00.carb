const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 3000;

// Serve static files
app.use(express.static(path.join(__dirname, '../public')));

// Vehicle data storage
const vehicles = [
  {
    id: 'vehicle-1',
    name: '车辆 A',
    lat: 39.9042,
    lng: 116.4074,
    speed: 0,
    direction: 0,
    history: []
  },
  {
    id: 'vehicle-2',
    name: '车辆 B',
    lat: 31.2304,
    lng: 121.4737,
    speed: 0,
    direction: 90,
    history: []
  }
];

// Speed threshold for alerts (km/h)
const SPEED_THRESHOLD = 80;

// Generate random movement
function generateMovement(vehicle) {
  const time = Date.now();

  // Update speed (random between 0 and 120 km/h)
  const targetSpeed = Math.random() * 120;
  vehicle.speed = vehicle.speed + (targetSpeed - vehicle.speed) * 0.1;

  // Calculate movement based on direction
  const speedMs = vehicle.speed / 3.6; // Convert km/h to m/s
  const deltaLat = (Math.cos(vehicle.direction * Math.PI / 180) * speedMs * 0.0001);
  const deltaLng = (Math.sin(vehicle.direction * Math.PI / 180) * speedMs * 0.0001);

  // Update direction occasionally
  if (Math.random() < 0.02) {
    vehicle.direction += (Math.random() - 0.5) * 30;
  }

  // Update position
  vehicle.lat += deltaLat;
  vehicle.lng += deltaLng;

  // Add to history (keep last 1000 points)
  vehicle.history.push({
    lat: vehicle.lat,
    lng: vehicle.lng,
    speed: vehicle.speed,
    direction: vehicle.direction,
    time: time
  });

  if (vehicle.history.length > 1000) {
    vehicle.history.shift();
  }

  // Check for speed alert
  const isSpeeding = vehicle.speed > SPEED_THRESHOLD;

  return {
    id: vehicle.id,
    name: vehicle.name,
    lat: vehicle.lat,
    lng: vehicle.lng,
    speed: vehicle.speed,
    direction: vehicle.direction,
    isSpeeding: isSpeeding
  };
}

// Broadcast vehicle updates
function broadcastUpdates() {
  const updates = vehicles.map(v => generateMovement(v));

  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(JSON.stringify({
        type: 'update',
        vehicles: updates,
        timestamp: Date.now()
      }));
    }
  });
}

// Send full history on connection
function sendHistory(ws) {
  const historyData = vehicles.map(v => ({
    id: v.id,
    name: v.name,
    history: v.history
  }));

  ws.send(JSON.stringify({
    type: 'history',
    vehicles: historyData
  }));
}

// WebSocket connection handler
wss.on('connection', (ws) => {
  console.log('New client connected');

  // Send history on connection
  sendHistory(ws);

  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message);

      if (data.type === 'request-history') {
        sendHistory(ws);
      } else if (data.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong' }));
      }
    } catch (error) {
      console.error('Error handling message:', error);
    }
  });

  ws.on('close', () => {
    console.log('Client disconnected');
  });

  ws.on('error', (error) => {
    console.error('WebSocket error:', error);
  });
});

// Start broadcasting updates
setInterval(broadcastUpdates, 1000);

// Start server
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Dashboard available at http://localhost:${PORT}`);
});

// Handle graceful shutdown
process.on('SIGTERM', () => {
  server.close(() => {
    console.log('Server terminated');
    process.exit(0);
  });
});
