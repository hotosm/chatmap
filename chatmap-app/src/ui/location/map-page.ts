const MAPLIBRE = 'https://unpkg.com/maplibre-gl@5.21.1/dist';

export const MAP_PAGE = `<!doctype html>
<html>
<head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<link rel="stylesheet" href="${MAPLIBRE}/maplibre-gl.css">
<style>
    html, body, #map { margin: 0; height: 100%; }
    #pin {
        position: absolute;
        left: 50%;
        top: 50%;
        width: 40px;
        height: 40px;
        margin: -40px 0 0 -20px;
        pointer-events: none;
        filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.4));
    }
    .position {
        width: 14px;
        height: 14px;
        border: 2px solid #fff;
        border-radius: 50%;
        background: #1A73E8;
        box-shadow: 0 0 3px rgba(0, 0, 0, 0.4);
    }
</style>
</head>
<body>
<div id="map"></div>
<svg id="pin" viewBox="0 0 16 16" fill="#F34D47">
    <path d="M8 16s6-5.686 6-10A6 6 0 0 0 2 6c0 4.314 6 10 6 10m0-7a3 3 0 1 1 0-6 3 3 0 0 1 0 6"/>
</svg>
<script>
    function send(message) {
        window.ReactNativeWebView.postMessage(JSON.stringify(message));
    }
</script>
<script src="${MAPLIBRE}/maplibre-gl.js" onerror="send({type: 'failed'})"></script>
<script>
    if (window.maplibregl) {
        const map = new maplibregl.Map({
            container: 'map',
            style: {
                version: 8,
                sources: {
                    osm: {
                        type: 'raster',
                        tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
                        tileSize: 256,
                        attribution: '&copy; OpenStreetMap contributors',
                        maxzoom: 19,
                    },
                },
                layers: [{id: 'osm', type: 'raster', source: 'osm'}],
            },
            center: [0, 0],
            zoom: 1,
            dragRotate: false,
            pitchWithRotate: false,
            touchPitch: false,
        });

        map.touchZoomRotate.disableRotation();

        const dot = document.createElement('div');
        dot.className = 'position';
        const position = new maplibregl.Marker({element: dot});
        let moved = false;

        map.on('dragstart', () => {
            moved = true;
        });
        map.on('zoomstart', (event) => {
            if (event.originalEvent) {
                moved = true;
            }
        });

        window.showPosition = (longitude, latitude) => {
            position.setLngLat([longitude, latitude]).addTo(map);

            if (!moved) {
                map.jumpTo({center: [longitude, latitude], zoom: 16});
            }
        };

        const report = () => {
            const center = map.getCenter().wrap();
            send({type: 'center', latitude: center.lat, longitude: center.lng});
        };

        map.on('load', () => {
            report();
            send({type: 'ready'});
        });
        map.on('moveend', report);
    }
</script>
</body>
</html>`;
