// Application State
const state = {
    vehicles: {},
    vehicleHistory: {},
    alerts: [],
    selectedVehicle: 'all',
    isPlaying: false,
    playbackIndex: 0,
    charts: {},
    reconnectAttempts: 0,
    maxReconnectAttempts: 5,
    reconnectDelay: 1000,
    speedLimit: 80 // km/h
};

// Initialize Map
let map;
let vehicleMarkers = {};
let playbackPolyline;

function initMap() {
    map = L.map('map').setView([35.0, 110.0], 5);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors',
        maxZoom: 19
    }).addTo(map);
}

// WebSocket Connection
let ws;
let reconnectTimeout;

function connect() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}`;

    try {
        ws = new WebSocket(wsUrl);

        ws.onopen = () => {
            console.log('WebSocket connected');
            updateConnectionStatus(true);
            state.reconnectAttempts = 0;

            // Request history
            sendWebSocketMessage({ type: 'request-history' });
        };

        ws.onmessage = (event) => {
            try {
                const data = JSON.parse(event.data);
                handleWebSocketMessage(data);
            } catch (error) {
                console.error('Error parsing WebSocket message:', error);
            }
        };

        ws.onclose = () => {
            console.log('WebSocket disconnected');
            updateConnectionStatus(false);
            attemptReconnect();
        };

        ws.onerror = (error) => {
            console.error('WebSocket error:', error);
            updateConnectionStatus(false);
        };

    } catch (error) {
        console.error('Error creating WebSocket connection:', error);
        updateConnectionStatus(false);
        attemptReconnect();
    }
}

function attemptReconnect() {
    if (state.reconnectAttempts < state.maxReconnectAttempts) {
        state.reconnectAttempts++;

        const delay = state.reconnectDelay * Math.pow(2, state.reconnectAttempts - 1);

        console.log(`Attempting to reconnect in ${delay}ms (attempt ${state.reconnectAttempts}/${state.maxReconnectAttempts})`);

        reconnectTimeout = setTimeout(() => {
            connect();
        }, delay);

        updateStatusText(`重连中... (${state.reconnectAttempts}/${state.maxReconnectAttempts})`);
    } else {
        updateStatusText('连接丢失 - 请刷新页面');
        showNotification('连接服务器失败，请刷新页面重试', 'error');
    }
}

function sendWebSocketMessage(message) {
    if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(message));
    }
}

function handleWebSocketMessage(data) {
    if (data.type === 'update') {
        handleVehicleUpdate(data.vehicles);
    } else if (data.type === 'history') {
        handleHistoryData(data.vehicles);
    } else if (data.type === 'pong') {
        // Ping-pong for connection health
    }
}

// Vehicle Update Handler
function handleVehicleUpdate(vehicles) {
    const now = new Date();
    document.getElementById('updateTime').textContent = `更新时间: ${now.toLocaleTimeString()}`;

    vehicles.forEach(vehicle => {
        // Update vehicle state
        state.vehicles[vehicle.id] = vehicle;

        // Check for speeding
        if (vehicle.isSpeeding) {
            handleSpeedAlert(vehicle);
        }

        // Update or create marker
        updateVehicleMarker(vehicle);

        // Update history for playback
        if (!state.vehicleHistory[vehicle.id]) {
            state.vehicleHistory[vehicle.id] = [];
        }
        state.vehicleHistory[vehicle.id].push({
            ...vehicle,
            time: Date.now()
        });

        // Limit history size
        if (state.vehicleHistory[vehicle.id].length > 1000) {
            state.vehicleHistory[vehicle.id].shift();
        }
    });

    // Update UI
    updateVehicleList();
    updateCharts();
}

function updateVehicleMarker(vehicle) {
    if (!vehicleMarkers[vehicle.id]) {
        // Create new marker
        const icon = L.divIcon({
            className: 'vehicle-marker',
            html: '🚗',
            iconSize: [30, 30],
            iconAnchor: [15, 15]
        });

        vehicleMarkers[vehicle.id] = L.marker([vehicle.lat, vehicle.lng], { icon })
            .addTo(map)
            .bindPopup(createPopupContent(vehicle));
    } else {
        // Update existing marker
        vehicleMarkers[vehicle.id].setLatLng([vehicle.lat, vehicle.lng]);
        vehicleMarkers[vehicle.id].setPopupContent(createPopupContent(vehicle));

        // Update marker appearance if speeding
        const marker = vehicleMarkers[vehicle.id];
        const iconElement = marker.getElement();
        if (iconElement) {
            if (vehicle.isSpeeding) {
                iconElement.classList.add('speeding');
            } else {
                iconElement.classList.remove('speeding');
            }
        }
    }

    // Fit map to show all vehicles
    if (state.selectedVehicle === 'all') {
        const bounds = Object.values(vehicleMarkers).map(marker => marker.getLatLng());
        if (bounds.length > 0) {
            map.fitBounds(L.latLngBounds(bounds), { padding: [50, 50], maxZoom: 10 });
        }
    }
}

function createPopupContent(vehicle) {
    return `
        <div style="text-align: center;">
            <h3 style="margin: 0 0 10px 0;">${vehicle.name}</h3>
            <p style="margin: 5px 0;">速度: ${vehicle.speed.toFixed(1)} km/h</p>
            <p style="margin: 5px 0;">方向: ${vehicle.direction.toFixed(0)}°</p>
            <p style="margin: 5px 0;">位置: ${vehicle.lat.toFixed(4)}, ${vehicle.lng.toFixed(4)}</p>
        </div>
    `;
}

// History Data Handler
function handleHistoryData(vehicles) {
    vehicles.forEach(vehicle => {
        state.vehicleHistory[vehicle.id] = vehicle.history || [];
    });

    populateVehicleSelect();
}

// Speed Alert Handler
function handleSpeedAlert(vehicle) {
    const now = new Date();
    const alertKey = `${vehicle.id}-${now.getTime()}`;

    // Prevent duplicate alerts (within 10 seconds)
    const recentAlert = state.alerts.find(alert =>
        alert.type === 'speed' &&
        alert.vehicleId === vehicle.id &&
        (now.getTime() - alert.time.getTime()) < 10000
    );

    if (recentAlert) return;

    const alert = {
        id: alertKey,
        type: 'speed',
        vehicleId: vehicle.id,
        vehicleName: vehicle.name,
        speed: vehicle.speed,
        time: now
    };

    state.alerts.unshift(alert);
    if (state.alerts.length > 100) {
        state.alerts.pop();
    }

    updateAlertsList();
    showNotification(`${vehicle.name} 超速! 当前速度: ${vehicle.speed.toFixed(1)} km/h`, 'warning');
    playAlertSound();
}

// Alert Sound (Browser notification sound)
function playAlertSound() {
    const audioContext = new (window.AudioContext || window.webkitAudioContext)();
    const oscillator = audioContext.createOscillator();
    const gainNode = audioContext.createGain();

    oscillator.connect(gainNode);
    gainNode.connect(audioContext.destination);

    oscillator.frequency.value = 800;
    oscillator.type = 'sine';
    gainNode.gain.value = 0.3;

    oscillator.start();
    setTimeout(() => {
        oscillator.stop();
        audioContext.close();
    }, 200);
}

// Browser Notifications
function showNotification(message, type = 'info') {
    // Request permission if needed
    if (Notification.permission === 'default') {
        Notification.requestPermission();
    }

    // Show browser notification if permitted
    if (Notification.permission === 'granted') {
        new Notification('车辆追踪警报', {
            body: message,
            icon: '🚗'
        });
    }

    // Also show in-app notification
    const notification = document.createElement('div');
    notification.className = `notification notification-${type}`;
    notification.textContent = message;
    notification.style.cssText = `
        position: fixed;
        top: 20px;
        right: 20px;
        padding: 1rem 1.5rem;
        background-color: ${type === 'error' || type === 'warning' ? '#f44336' : '#4CAF50'};
        color: white;
        border-radius: 4px;
        box-shadow: 0 4px 6px rgba(0,0,0,0.3);
        z-index: 2000;
        animation: slideIn 0.3s ease;
    `;

    document.body.appendChild(notification);

    setTimeout(() => {
        notification.style.opacity = '0';
        setTimeout(() => notification.remove(), 300);
    }, 5000);
}

// UI Updates
function updateConnectionStatus(connected) {
    const indicator = document.querySelector('.status-indicator');
    const statusText = document.getElementById('statusText');

    if (connected) {
        indicator.classList.add('connected');
        updateStatusText('已连接');
    } else {
        indicator.classList.remove('connected');
        updateStatusText('未连接');
    }
}

function updateStatusText(text) {
    document.getElementById('statusText').textContent = text;
}

function updateVehicleList() {
    const vehicleList = document.getElementById('vehicleList');
    vehicleList.innerHTML = '';

    Object.values(state.vehicles).forEach(vehicle => {
        const item = document.createElement('div');
        item.className = 'vehicle-item';
        if (state.selectedVehicle === vehicle.id) {
            item.classList.add('active');
        }

        item.innerHTML = `
            <div class="name">${vehicle.name}</div>
            <div class="info">
                速度: ${vehicle.speed.toFixed(1)} km/h |
                方向: ${vehicle.direction.toFixed(0)}°
            </div>
        `;

        item.addEventListener('click', () => {
            selectVehicle(vehicle.id);
        });

        vehicleList.appendChild(item);
    });
}

function updateAlertsList() {
    const alertsList = document.getElementById('alertsList');
    alertsList.innerHTML = '';

    state.alerts.slice(0, 20).forEach(alert => {
        const item = document.createElement('div');
        item.className = 'alert-item';

        item.innerHTML = `
            <div class="message">${alert.vehicleName} 超速 (${alert.speed.toFixed(1)} km/h)</div>
            <div class="time">${alert.time.toLocaleString()}</div>
        `;

        alertsList.appendChild(item);
    });
}

function populateVehicleSelect() {
    const select = document.getElementById('vehicleSelect');
    select.innerHTML = '<option value="all">所有车辆</option>';

    Object.keys(state.vehicleHistory).forEach(vehicleId => {
        const vehicle = Object.values(state.vehicles).find(v => v.id === vehicleId);
        const vehicleName = vehicle ? vehicle.name : vehicleId;

        const option = document.createElement('option');
        option.value = vehicleId;
        option.textContent = vehicleName;
        select.appendChild(option);
    });
}

function selectVehicle(vehicleId) {
    state.selectedVehicle = vehicleId;

    // Update vehicle select
    const select = document.getElementById('vehicleSelect');
    select.value = vehicleId;

    // Update vehicle list highlighting
    updateVehicleList();

    // Focus on selected vehicle
    if (vehicleId !== 'all' && vehicleMarkers[vehicleId]) {
        const marker = vehicleMarkers[vehicleId];
        map.setView(marker.getLatLng(), 13);
        marker.openPopup();
    }
}

// Charts
function initCharts() {
    // Speed Chart
    const speedCtx = document.getElementById('speedChart').getContext('2d');
    state.charts.speed = new Chart(speedCtx, {
        type: 'line',
        data: {
            labels: [],
            datasets: []
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    labels: { color: '#e0e0e0' }
                }
            },
            scales: {
                y: {
                    beginAtZero: true,
                    ticks: { color: '#e0e0e0' },
                    grid: { color: '#404040' }
                },
                x: {
                    ticks: { color: '#e0e0e0' },
                    grid: { color: '#404040' }
                }
            }
        }
    });

    // Distance Chart
    const distanceCtx = document.getElementById('distanceChart').getContext('2d');
    state.charts.distance = new Chart(distanceCtx, {
        type: 'bar',
        data: {
            labels: [],
            datasets: [{
                label: '行驶距离 (km)',
                data: [],
                backgroundColor: 'rgba(33, 150, 243, 0.6)',
                borderColor: 'rgba(33, 150, 243, 1)',
                borderWidth: 1
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    labels: { color: '#e0e0e0' }
                }
            },
            scales: {
                y: {
                    beginAtZero: true,
                    ticks: { color: '#e0e0e0' },
                    grid: { color: '#404040' }
                },
                x: {
                    ticks: { color: '#e0e0e0' },
                    grid: { color: '#404040' }
                }
            }
        }
    });
}

function updateCharts() {
    updateSpeedChart();
    updateDistanceChart();
}

function updateSpeedChart() {
    const chart = state.charts.speed;
    const labels = [];
    const datasets = [];

    Object.entries(state.vehicles).forEach(([id, vehicle]) => {
        const history = state.vehicleHistory[id] || [];
        const last20 = history.slice(-20);

        if (id === Object.keys(state.vehicles)[0]) {
            labels.push(...last20.map((_, i) => `${i * 5}s`));
        }

        datasets.push({
            label: vehicle.name,
            data: last20.map(h => h.speed),
            borderColor: id === 'vehicle-1' ? '#2196F3' : '#4CAF50',
            backgroundColor: 'transparent',
            tension: 0.4
        });
    });

    chart.data.labels = labels;
    chart.data.datasets = datasets;
    chart.update('none');
}

function updateDistanceChart() {
    const chart = state.charts.distance;
    const labels = [];
    const data = [];

    Object.entries(state.vehicles).forEach(([id, vehicle]) => {
        const history = state.vehicleHistory[id] || [];
        let distance = 0;

        for (let i = 1; i < history.length; i++) {
            const lat1 = history[i - 1].lat;
            const lng1 = history[i - 1].lng;
            const lat2 = history[i].lat;
            const lng2 = history[i].lng;

            // Haversine formula for distance
            const R = 6371; // Earth's radius in km
            const dLat = (lat2 - lat1) * Math.PI / 180;
            const dLng = (lng2 - lng1) * Math.PI / 180;
            const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
                      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
                      Math.sin(dLng/2) * Math.sin(dLng/2);
            const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
            distance += R * c;
        }

        labels.push(vehicle.name);
        data.push(distance);
    });

    chart.data.labels = labels;
    chart.data.datasets[0].data = data;
    chart.update('none');
}

// Playback Feature
function initPlayback() {
    const modal = document.getElementById('playbackModal');
    const playPauseBtn = document.getElementById('playPauseBtn');
    const stopBtn = document.getElementById('stopBtn');
    const timeline = document.getElementById('timeline');
    const speedSelect = document.getElementById('playbackSpeed');
    const closeModalBtn = document.getElementById('closeModal');

    // Event listeners
    closeModalBtn.addEventListener('click', closePlayback);
    stopBtn.addEventListener('click', stopPlayback);
    playPauseBtn.addEventListener('click', togglePlayback);
    timeline.addEventListener('input', seekPlayback);
    speedSelect.addEventListener('change', updatePlaybackSpeed);
}

function openPlayback() {
    const modal = document.getElementById('playbackModal');
    modal.classList.add('active');
    resetPlayback();
}

function closePlayback() {
    const modal = document.getElementById('playbackModal');
    modal.classList.remove('active');
    stopPlayback();
}

function resetPlayback() {
    state.playbackIndex = 0;
    state.isPlaying = false;
    updatePlaybackUI();
}

function togglePlayback() {
    state.isPlaying = !state.isPlaying;
    updatePlaybackUI();

    if (state.isPlaying) {
        startPlayback();
    }
}

function startPlayback() {
    if (!state.isPlaying) return;

    const vehicleId = state.selectedVehicle === 'all' ? 'vehicle-1' : state.selectedVehicle;
    const history = state.vehicleHistory[vehicleId];

    if (!history || history.length === 0) {
        showNotification('没有可用的历史数据', 'warning');
        state.isPlaying = false;
        updatePlaybackUI();
        return;
    }

    const speed = parseInt(document.getElementById('playbackSpeed').value);
    const interval = 1000 / speed;

    const playInterval = setInterval(() => {
        if (!state.isPlaying) {
            clearInterval(playInterval);
            return;
        }

        if (state.playbackIndex >= history.length) {
            state.isPlaying = false;
            updatePlaybackUI();
            clearInterval(playInterval);
            return;
        }

        showPlaybackPoint(history[state.playbackIndex]);
        state.playbackIndex++;
        updatePlaybackUI();

    }, interval);
}

function showPlaybackPoint(point) {
    // Update marker position
    const vehicleId = point.id;
    if (!vehicleMarkers[vehicleId]) {
        const icon = L.divIcon({
            className: 'vehicle-marker',
            html: '🚗',
            iconSize: [30, 30],
            iconAnchor: [15, 15]
        });

        vehicleMarkers[vehicleId] = L.marker([point.lat, point.lng], { icon })
            .addTo(map)
            .bindPopup(createPopupContent(point));
    } else {
        vehicleMarkers[vehicleId].setLatLng([point.lat, point.lng]);
    }

    // Draw polyline trail
    if (!playbackPolyline) {
        playbackPolyline = L.polyline([], {
            color: '#2196F3',
            weight: 3,
            opacity: 0.7
        }).addTo(map);
    }

    const vehicleId = point.id;
    const history = state.vehicleHistory[vehicleId];
    const pointsToShow = history.slice(0, state.playbackIndex + 1).map(p => [p.lat, p.lng]);
    playbackPolyline.setLatLngs(pointsToShow);

    // Update playback info
    const time = new Date(point.time);
    document.getElementById('playbackTime').textContent = time.toLocaleTimeString();
    const progress = ((state.playbackIndex + 1) / history.length * 100).toFixed(1);
    document.getElementById('playbackProgress').textContent = `${progress}%`;
    document.getElementById('timeline').value = progress;

    // Follow vehicle
    map.setView([point.lat, point.lng], 13);
}

function stopPlayback() {
    state.isPlaying = false;
    state.playbackIndex = 0;
    updatePlaybackUI();

    if (playbackPolyline) {
        map.removeLayer(playbackPolyline);
        playbackPolyline = null;
    }
}

function seekPlayback() {
    const vehicleId = state.selectedVehicle === 'all' ? 'vehicle-1' : state.selectedVehicle;
    const history = state.vehicleHistory[vehicleId];

    if (!history || history.length === 0) return;

    const timeline = document.getElementById('timeline');
    const percent = parseFloat(timeline.value);
    state.playbackIndex = Math.floor((percent / 100) * history.length);

    if (state.playbackIndex > 0) {
        showPlaybackPoint(history[state.playbackIndex]);
    }
}

function updatePlaybackSpeed() {
    // Speed change handled in startPlayback
}

function updatePlaybackUI() {
    const btn = document.getElementById('playPauseBtn');
    btn.textContent = state.isPlaying ? '暂停' : '播放';
}

// Event Listeners
function initEventListeners() {
    // Vehicle select change
    document.getElementById('vehicleSelect').addEventListener('change', (e) => {
        selectVehicle(e.target.value);
    });

    // Playback button
    document.getElementById('playbackBtn').addEventListener('click', openPlayback);

    // Close modal on outside click
    document.getElementById('playbackModal').addEventListener('click', (e) => {
        if (e.target.id === 'playbackModal') {
            closePlayback();
        }
    });
}

// Initialize Application
function init() {
    initMap();
    initCharts();
    initPlayback();
    initEventListeners();
    connect();

    // Request notification permission
    if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission();
    }

    // Start connection health check
    setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
            sendWebSocketMessage({ type: 'ping' });
        }
    }, 30000);
}

// Start app when DOM is ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();

}
