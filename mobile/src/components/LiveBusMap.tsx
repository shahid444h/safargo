import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Linking,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { LiveBusTelemetry } from '../types';

const NativeWebView = WebView as unknown as React.ComponentType<any>;

interface Props {
  bus: LiveBusTelemetry;
  customerLocation?: { lat: number; lng: number } | null;
  latencyMs: number | null;
  wsConnected: boolean;
  height?: number;
}

const GOOGLE_MAPS_KEY = (process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY || '').trim();

function buildGoogleMapsHtml(apiKey: string): string {
  const safeKey = encodeURIComponent(apiKey);
  return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <style>html,body,#map{margin:0;padding:0;width:100%;height:100%;background:#eef2f6;}</style>
  <script src="https://maps.googleapis.com/maps/api/js?key=${safeKey}"></script>
</head>
<body>
  <div id="map"></div>
  <script>
    var gMap = new google.maps.Map(document.getElementById('map'), {
      center: { lat: 17.385, lng: 78.4867 },
      zoom: 12,
      disableDefaultUI: true,
      mapTypeId: 'roadmap'
    });
    var routeLine = new google.maps.Polyline({ strokeColor: '#0F766E', strokeOpacity: 0.75, strokeWeight: 4, map: gMap });
    var trailLine = new google.maps.Polyline({ strokeColor: '#10B981', strokeOpacity: 0.95, strokeWeight: 5, map: gMap });
    var busMarker = null, pickupMarker = null, dropMarker = null, userMarker = null;
    var lastState = null, didFit = false;
    window.setSafarGoLayer = function(mode) { gMap.setMapTypeId(mode === 'satellite' ? 'hybrid' : 'roadmap'); };
    window.zoomSafarGo = function(d) { gMap.setZoom((gMap.getZoom() || 12) + d); };
    window.focusSafarGoTarget = function(target) {
      if (!lastState) return;
      var isLive = lastState.gpsSource === 'live_device';
      var bPos = {
        lat: isLive ? lastState.busLat : ((lastState.waypoints && lastState.waypoints[0]) ? lastState.waypoints[0].lat : lastState.busLat),
        lng: isLive ? lastState.busLng : ((lastState.waypoints && lastState.waypoints[0]) ? lastState.waypoints[0].lng : lastState.busLng)
      };
      if (target === 'bus') { gMap.panTo(bPos); gMap.setZoom(15); }
      else if (target === 'pickup' && lastState.waypoints && lastState.waypoints[0]) {
        gMap.panTo({ lat: lastState.waypoints[0].lat, lng: lastState.waypoints[0].lng }); gMap.setZoom(15);
      } else if (target === 'me' && lastState.userLat != null) {
        gMap.panTo({ lat: lastState.userLat, lng: lastState.userLng }); gMap.setZoom(15);
      } else {
        var bounds = new google.maps.LatLngBounds();
        bounds.extend(bPos);
        if (lastState.waypoints) lastState.waypoints.forEach(function(w) { bounds.extend({ lat: w.lat, lng: w.lng }); });
        if (lastState.userLat != null) bounds.extend({ lat: lastState.userLat, lng: lastState.userLng });
        gMap.fitBounds(bounds, 48);
      }
    };
    window.updateSafarGoMap = function(state) {
      lastState = state;
      var isLive = state.gpsSource === 'live_device';
      var bPos = {
        lat: isLive ? state.busLat : ((state.waypoints && state.waypoints[0]) ? state.waypoints[0].lat : state.busLat),
        lng: isLive ? state.busLng : ((state.waypoints && state.waypoints[0]) ? state.waypoints[0].lng : state.busLng)
      };
      if (!busMarker) {
        busMarker = new google.maps.Marker({ position: bPos, map: gMap, label: { text: state.busNumber || 'BUS', color: '#fff', fontSize: '10px', fontWeight: 'bold' } });
      } else { busMarker.setPosition(bPos); }
      if (state.waypoints && state.waypoints.length >= 2) {
        routeLine.setPath(state.waypoints.map(function(w) { return { lat: w.lat, lng: w.lng }; }));
        var p0 = { lat: state.waypoints[0].lat, lng: state.waypoints[0].lng };
        var d0 = { lat: state.waypoints[state.waypoints.length - 1].lat, lng: state.waypoints[state.waypoints.length - 1].lng };
        if (!pickupMarker) pickupMarker = new google.maps.Marker({ position: p0, map: gMap, title: 'Pickup' });
        else pickupMarker.setPosition(p0);
        if (!dropMarker) dropMarker = new google.maps.Marker({ position: d0, map: gMap, title: 'Drop' });
        else dropMarker.setPosition(d0);
      }
      if (isLive && state.recentTrail && state.recentTrail.length >= 2) {
        trailLine.setPath(state.recentTrail.map(function(p) { return { lat: p.lat, lng: p.lng }; }));
      } else { trailLine.setPath([]); }
      if (state.userLat != null && state.userLng != null) {
        var uPos = { lat: state.userLat, lng: state.userLng };
        if (!userMarker) userMarker = new google.maps.Marker({ position: uPos, map: gMap, title: 'You' });
        else userMarker.setPosition(uPos);
      }
      if (!didFit) { didFit = true; window.focusSafarGoTarget('all'); }
    };
  </script>
</body>
</html>`;
}

const LEAFLET_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #eef2f6; }
    .bus-wrap {
      display: flex; flex-direction: column; align-items: center;
    }
    .bus-pill {
      display: flex; align-items: center; gap: 5px;
      background: #0F766E; color: #fff; border: 2.5px solid #fff;
      border-radius: 14px; padding: 4px 9px;
      font-family: system-ui, sans-serif; font-size: 11px; font-weight: 800;
      box-shadow: 0 5px 14px rgba(15,23,42,0.4);
      white-space: nowrap;
    }
    .bus-icon-circle {
      width: 34px; height: 34px; border-radius: 50%;
      background: #10B981; border: 3px solid #fff;
      display: flex; align-items: center; justify-content: center;
      font-size: 18px; box-shadow: 0 0 0 6px rgba(16,185,129,0.28), 0 4px 12px rgba(0,0,0,0.35);
      margin-top: 3px;
    }
    .pin-label {
      font-family: system-ui, sans-serif; font-size: 11px; font-weight: 800;
      padding: 4px 8px; border-radius: 12px; color: #fff;
      border: 2px solid #fff; box-shadow: 0 3px 10px rgba(0,0,0,0.3);
      white-space: nowrap;
    }
    .you-dot {
      width: 18px; height: 18px; border-radius: 50%;
      background: #2563EB; border: 3px solid #fff;
      box-shadow: 0 0 0 7px rgba(37,99,235,0.28), 0 2px 8px rgba(0,0,0,0.3);
      margin: 3px auto 0;
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    var map = L.map('map', { zoomControl: false, attributionControl: false, maxZoom: 21 }).setView([24.6949, 46.685], 13);

    var streetLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxNativeZoom: 18,
      maxZoom: 21
    }).addTo(map);

    var fallbackStreet = L.tileLayer('https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png', {
      maxNativeZoom: 18,
      maxZoom: 21
    });
    var switchedToFallback = false;
    streetLayer.on('tileerror', function() {
      if (!switchedToFallback && currentLayer === 'street') {
        switchedToFallback = true;
        map.removeLayer(streetLayer);
        fallbackStreet.addTo(map);
      }
    });

    var satLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxNativeZoom: 17,
      maxZoom: 21
    });
    var satLabels = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
      maxNativeZoom: 17,
      maxZoom: 21
    });

    var currentLayer = 'street';
    window.setSafarGoLayer = function(mode) {
      if (mode === currentLayer) return;
      currentLayer = mode;
      if (mode === 'satellite') {
        map.removeLayer(streetLayer);
        map.removeLayer(fallbackStreet);
        satLayer.addTo(map);
        satLabels.addTo(map);
      } else {
        map.removeLayer(satLayer);
        map.removeLayer(satLabels);
        (switchedToFallback ? fallbackStreet : streetLayer).addTo(map);
      }
    };

    var routeLine = L.polyline([], { color: '#0F766E', weight: 4, opacity: 0.6, dashArray: '8,6' }).addTo(map);
    var trailLine = L.polyline([], { color: '#10B981', weight: 5.5, opacity: 0.95 }).addTo(map);
    var walkLine = L.polyline([], { color: '#2563EB', weight: 4.5, opacity: 0.9, dashArray: '6,8' }).addTo(map);
    var stopGroup = L.layerGroup().addTo(map);
    var busMarker = null;
    var pickupMarker = null;
    var dropMarker = null;
    var userMarker = null;
    var didInitialFit = false;
    var lastState = null;
    var lastRouteSig = '';
    var lastWalkSig = '';
    var animFrame = null;
    var animPos = null;

    function glideBusMarker(targetLat, targetLng, busNumber, speedKmh, isLive) {
      if (!busMarker) {
        animPos = [targetLat, targetLng];
        busMarker = L.marker(animPos, {
          icon: createBusIcon(busNumber, speedKmh, isLive),
          zIndexOffset: 1000
        }).addTo(map);
        return;
      }
      busMarker.setIcon(createBusIcon(busNumber, speedKmh, isLive));
      var startLat = animPos ? animPos[0] : targetLat;
      var startLng = animPos ? animPos[1] : targetLng;
      if (Math.abs(targetLat - startLat) < 1e-7 && Math.abs(targetLng - startLng) < 1e-7) {
        return;
      }
      if (animFrame) cancelAnimationFrame(animFrame);
      var startTime = performance.now();
      var duration = 200;
      function step(now) {
        var t = Math.min(1, (now - startTime) / duration);
        var curLat = startLat + (targetLat - startLat) * t;
        var curLng = startLng + (targetLng - startLng) * t;
        animPos = [curLat, curLng];
        busMarker.setLatLng(animPos);
        if (t < 1) {
          animFrame = requestAnimationFrame(step);
        }
      }
      animFrame = requestAnimationFrame(step);
    }

    function createBusIcon(busNumber, speedKmh, isLive) {
      var bg = isLive ? '#059669' : '#64748B';
      var statusTxt = isLive ? (speedKmh + ' km/h') : 'GPS Off';
      var circleStyle = isLive ? '' : 'background:#64748B;box-shadow:none;';
      var html = '<div class="bus-wrap">' +
        '<div class="bus-pill" style="background:' + bg + '">' + busNumber + ' • ' + statusTxt + '</div>' +
        '<div class="bus-icon-circle" style="' + circleStyle + '">🚌</div>' +
      '</div>';
      return L.divIcon({
        className: '',
        html: html,
        iconSize: [145, 62],
        iconAnchor: [72, 42]
      });
    }

    function createPinIcon(text, bg) {
      return L.divIcon({
        className: '',
        html: '<div class="pin-label" style="background:' + bg + '">' + text + '</div>',
        iconSize: [130, 28],
        iconAnchor: [65, 14]
      });
    }

    function createYouIcon() {
      return L.divIcon({
        className: '',
        html: '<div class="bus-wrap"><div class="pin-label" style="background:#2563EB">You</div><div class="you-dot"></div></div>',
        iconSize: [60, 48],
        iconAnchor: [30, 36]
      });
    }

    function fetchOsrmRoute(pts, targetLine) {
      if (!pts || pts.length < 2) return;
      var coordStr = pts.map(function(p) { return p[1] + ',' + p[0]; }).join(';');
      fetch('https://router.project-osrm.org/route/v1/driving/' + coordStr + '?overview=full&geometries=geojson')
        .then(function(r) { return r.json(); })
        .then(function(data) {
          if (data && data.routes && data.routes[0] && data.routes[0].geometry) {
            var coords = data.routes[0].geometry.coordinates.map(function(c) { return [c[1], c[0]]; });
            targetLine.setLatLngs(coords);
          }
        })
        .catch(function() {});
    }

    window.updateSafarGoMap = function(state) {
      lastState = state;
      var isLive = state.gpsSource === 'live_device';
      var displayLat = isLive
        ? state.busLat
        : (state.waypoints && state.waypoints.length ? state.waypoints[0].lat : state.busLat);
      var displayLng = isLive
        ? state.busLng
        : (state.waypoints && state.waypoints.length ? state.waypoints[0].lng : state.busLng);

      glideBusMarker(displayLat, displayLng, state.busNumber, state.speedKmh, isLive);

      if (isLive && state.recentTrail && state.recentTrail.length >= 2) {
        trailLine.setLatLngs(state.recentTrail.map(function(p) { return [p.lat, p.lng]; }));
      } else {
        trailLine.setLatLngs([]);
      }

      if (state.waypoints && state.waypoints.length >= 2) {
        var wpCoords = state.waypoints.map(function(w) { return [w.lat, w.lng]; });
        var routeSig = state.scheduleId + '_' + wpCoords.length;
        if (lastRouteSig !== routeSig) {
          lastRouteSig = routeSig;
          routeLine.setLatLngs(wpCoords);
          fetchOsrmRoute(wpCoords, routeLine);

          stopGroup.clearLayers();
          state.waypoints.forEach(function(w, idx) {
            if (idx > 0 && idx < state.waypoints.length - 1) {
              L.circleMarker([w.lat, w.lng], {
                radius: 5,
                color: '#0F172A',
                fillColor: '#38BDF8',
                fillOpacity: 1,
                weight: 2
              }).bindTooltip(w.label || ('Stop ' + idx)).addTo(stopGroup);
            }
          });
        }

        var pPt = wpCoords[0];
        var dPt = wpCoords[wpCoords.length - 1];
        if (!pickupMarker) {
          pickupMarker = L.marker(pPt, { icon: createPinIcon('📍 Pickup', '#D97706'), zIndexOffset: 500 }).addTo(map);
        } else {
          pickupMarker.setLatLng(pPt);
        }
        if (!dropMarker) {
          dropMarker = L.marker(dPt, { icon: createPinIcon('🏁 Drop', '#7C3AED'), zIndexOffset: 400 }).addTo(map);
        } else {
          dropMarker.setLatLng(dPt);
        }
      }

      if (state.userLat != null && state.userLng != null) {
        var uPt = [state.userLat, state.userLng];
        if (!userMarker) {
          userMarker = L.marker(uPt, { icon: createYouIcon(), zIndexOffset: 900 }).addTo(map);
        } else {
          userMarker.setLatLng(uPt);
        }
        if (state.waypoints && state.waypoints.length > 0) {
          var p0 = [state.waypoints[0].lat, state.waypoints[0].lng];
          var wSig = uPt[0].toFixed(3) + ',' + uPt[1].toFixed(3) + '-' + p0[0].toFixed(3) + ',' + p0[1].toFixed(3);
          if (lastWalkSig !== wSig) {
            lastWalkSig = wSig;
            walkLine.setLatLngs([uPt, p0]);
            fetchOsrmRoute([uPt, p0], walkLine);
          }
        }
      }

      if (!didInitialFit) {
        didInitialFit = true;
        window.focusSafarGoTarget('all');
      }
    };

    window.zoomSafarGo = function(delta) {
      map.setZoom(map.getZoom() + delta);
    };

    window.focusSafarGoTarget = function(target) {
      if (!lastState) return;
      var isLive = lastState.gpsSource === 'live_device';
      var bLat = isLive
        ? lastState.busLat
        : (lastState.waypoints && lastState.waypoints.length ? lastState.waypoints[0].lat : lastState.busLat);
      var bLng = isLive
        ? lastState.busLng
        : (lastState.waypoints && lastState.waypoints.length ? lastState.waypoints[0].lng : lastState.busLng);
      if (target === 'bus') {
        map.setView([bLat, bLng], 16, { animate: true });
      } else if (target === 'pickup' && lastState.waypoints && lastState.waypoints.length > 0) {
        map.setView([lastState.waypoints[0].lat, lastState.waypoints[0].lng], 16, { animate: true });
      } else if (target === 'me' && lastState.userLat != null) {
        map.setView([lastState.userLat, lastState.userLng], 16, { animate: true });
      } else {
        var pts = [[bLat, bLng]];
        if (lastState.waypoints && lastState.waypoints.length > 0) {
          pts.push([lastState.waypoints[0].lat, lastState.waypoints[0].lng]);
        }
        if (lastState.userLat != null) {
          pts.push([lastState.userLat, lastState.userLng]);
        }
        if (pts.length === 1) {
          map.setView(pts[0], 15, { animate: true });
        } else {
          map.fitBounds(L.latLngBounds(pts), { padding: [55, 55], maxZoom: 16 });
        }
      }
    };
  </script>
</body>
</html>`;

export const LiveBusMap: React.FC<Props> = ({
  bus,
  customerLocation,
  latencyMs,
  wsConnected,
  height = 360,
}) => {
  const inlineRef = useRef<any>(null);
  const fullRef = useRef<any>(null);
  const [inlineReady, setInlineReady] = useState(false);
  const [fullReady, setFullReady] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);
  const [layer, setLayer] = useState<'street' | 'satellite'>('street');

  const payloadJson = useMemo(
    () =>
      JSON.stringify({
        scheduleId: bus.scheduleId,
        busLat: bus.lat,
        busLng: bus.lng,
        busNumber: bus.busNumber,
        speedKmh: bus.speedKmh,
        gpsSource: bus.gpsSource,
        recentTrail: bus.recentTrail ?? [],
        waypoints: bus.waypoints,
        userLat: customerLocation?.lat ?? null,
        userLng: customerLocation?.lng ?? null,
      }),
    [bus, customerLocation]
  );

  useEffect(() => {
    if (inlineReady && inlineRef.current) {
      inlineRef.current.injectJavaScript(
        `window.updateSafarGoMap && window.updateSafarGoMap(${payloadJson}); true;`
      );
    }
    if (fullScreen && fullReady && fullRef.current) {
      fullRef.current.injectJavaScript(
        `window.updateSafarGoMap && window.updateSafarGoMap(${payloadJson}); true;`
      );
    }
  }, [inlineReady, fullReady, fullScreen, payloadJson]);

  const sendAction = (js: string) => {
    const ref = fullScreen ? fullRef : inlineRef;
    ref.current?.injectJavaScript(`${js}; true;`);
  };

  const toggleLayer = () => {
    const next = layer === 'street' ? 'satellite' : 'street';
    setLayer(next);
    inlineRef.current?.injectJavaScript(
      `window.setSafarGoLayer && window.setSafarGoLayer('${next}'); true;`
    );
    fullRef.current?.injectJavaScript(
      `window.setSafarGoLayer && window.setSafarGoLayer('${next}'); true;`
    );
  };

  const renderOverlayControls = (isExpanded: boolean) => (
    <>
      <View style={styles.hudTop} pointerEvents="box-none">
        <View style={styles.hudPill}>
          <View
            style={[
              styles.liveDot,
              {
                backgroundColor:
                  bus.gpsSource === 'live_device'
                    ? '#10B981'
                    : wsConnected
                      ? '#F59E0B'
                      : '#EF4444',
              },
            ]}
          />
          <Text style={styles.hudText}>
            {bus.gpsSource === 'live_device'
              ? `REAL BUS GPS${latencyMs !== null ? ` • ${latencyMs}ms` : ''}`
              : wsConnected
                ? 'LOCATION UNAVAILABLE'
                : 'SYNCING...'}
          </Text>
        </View>

        <View style={styles.topRightBtns}>
          <TouchableOpacity style={styles.iconBtn} onPress={toggleLayer}>
            <Ionicons
              name={layer === 'street' ? 'earth' : 'map'}
              size={15}
              color="#FFFFFF"
            />
            <Text style={styles.focusText}>
              {layer === 'street' ? 'Satellite' : 'Street'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => setFullScreen(!isExpanded)}
          >
            <Ionicons
              name={isExpanded ? 'contract' : 'expand'}
              size={15}
              color="#FFFFFF"
            />
          </TouchableOpacity>
        </View>
      </View>

      {/* Zoom +/- Buttons */}
      <View style={styles.zoomCol}>
        <TouchableOpacity
          style={styles.zoomBtn}
          onPress={() => sendAction('window.zoomSafarGo && window.zoomSafarGo(1)')}
        >
          <Ionicons name="add" size={18} color="#0F172A" />
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.zoomBtn}
          onPress={() => sendAction('window.zoomSafarGo && window.zoomSafarGo(-1)')}
        >
          <Ionicons name="remove" size={18} color="#0F172A" />
        </TouchableOpacity>
      </View>

      {/* Bottom Focus Controls */}
      <View style={styles.controlsRow}>
        <TouchableOpacity
          style={styles.focusBtn}
          onPress={() =>
            sendAction("window.focusSafarGoTarget && window.focusSafarGoTarget('all')")
          }
        >
          <Ionicons name="scan-outline" size={13} color="#FFFFFF" />
          <Text style={styles.focusText}>All</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.focusBtn}
          onPress={() =>
            sendAction("window.focusSafarGoTarget && window.focusSafarGoTarget('bus')")
          }
        >
          <Ionicons name="bus" size={13} color="#34D399" />
          <Text style={styles.focusText}>Bus</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.focusBtn}
          onPress={() =>
            sendAction("window.focusSafarGoTarget && window.focusSafarGoTarget('pickup')")
          }
        >
          <Ionicons name="location" size={13} color="#FBBF24" />
          <Text style={styles.focusText}>Pickup</Text>
        </TouchableOpacity>
        {customerLocation && (
          <TouchableOpacity
            style={styles.focusBtn}
            onPress={() =>
              sendAction("window.focusSafarGoTarget && window.focusSafarGoTarget('me')")
            }
          >
            <Ionicons name="person" size={13} color="#60A5FA" />
            <Text style={styles.focusText}>Me</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          style={styles.focusBtn}
          onPress={() => {
            const isLive = bus.gpsSource === 'live_device';
            const lat = isLive ? bus.lat : bus.waypoints?.[0]?.lat ?? bus.lat;
            const lng = isLive ? bus.lng : bus.waypoints?.[0]?.lng ?? bus.lng;
            Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`).catch(() => {});
          }}
        >
          <Ionicons name="open-outline" size={13} color="#A7F3D0" />
          <Text style={styles.focusText}>Google Maps</Text>
        </TouchableOpacity>
      </View>
    </>
  );

  return (
    <>
      <View style={[styles.mapCard, { height }]}>
        {Platform.OS === 'web' ? (
          <View style={styles.webFallback}>
            <Ionicons name="bus" size={32} color="#0F766E" />
            <Text style={styles.webText}>
              {bus.gpsSource === 'live_device'
                ? `🚌 ${bus.busNumber} at ${bus.lat.toFixed(5)}°, ${bus.lng.toFixed(5)}°`
                : `🚌 ${bus.busNumber} • Driver GPS not available (trip not started)`}
            </Text>
          </View>
        ) : (
          <NativeWebView
            ref={inlineRef}
            source={{
              html: GOOGLE_MAPS_KEY ? buildGoogleMapsHtml(GOOGLE_MAPS_KEY) : LEAFLET_HTML,
              baseUrl: 'https://safargo.app',
            }}
            style={styles.webview}
            javaScriptEnabled
            domStorageEnabled
            nestedScrollEnabled
            mixedContentMode="always"
            originWhitelist={['*']}
            onLoadEnd={() => {
              setInlineReady(true);
              inlineRef.current?.injectJavaScript(
                `window.updateSafarGoMap && window.updateSafarGoMap(${payloadJson}); window.setSafarGoLayer && window.setSafarGoLayer('${layer}'); true;`
              );
            }}
          />
        )}
        {renderOverlayControls(false)}
      </View>

      {/* Full-Screen Detailed Street/Satellite Map Modal */}
      <Modal visible={fullScreen} animationType="slide">
        <View style={styles.fullWrap}>
          <NativeWebView
            ref={fullRef}
            source={{
              html: GOOGLE_MAPS_KEY ? buildGoogleMapsHtml(GOOGLE_MAPS_KEY) : LEAFLET_HTML,
              baseUrl: 'https://safargo.app',
            }}
            style={styles.webview}
            javaScriptEnabled
            domStorageEnabled
            mixedContentMode="always"
            originWhitelist={['*']}
            onLoadEnd={() => {
              setFullReady(true);
              fullRef.current?.injectJavaScript(
                `window.updateSafarGoMap && window.updateSafarGoMap(${payloadJson}); window.setSafarGoLayer && window.setSafarGoLayer('${layer}'); true;`
              );
            }}
          />
          {renderOverlayControls(true)}
        </View>
      </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  mapCard: {
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#E2E8F0',
    position: 'relative',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  fullWrap: { flex: 1, backgroundColor: '#E2E8F0', paddingTop: 32 },
  webview: { flex: 1, backgroundColor: 'transparent' },
  webFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  webText: { fontWeight: '700', color: '#0F172A' },
  hudTop: {
    position: 'absolute',
    top: 12,
    left: 10,
    right: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  hudPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(15, 23, 42, 0.88)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
  },
  topRightBtns: { flexDirection: 'row', gap: 6 },
  iconBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(15, 23, 42, 0.88)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
  },
  liveDot: { width: 7, height: 7, borderRadius: 4 },
  hudText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  zoomCol: {
    position: 'absolute',
    right: 10,
    top: '36%',
    gap: 6,
  },
  zoomBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  controlsRow: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    flexDirection: 'row',
    gap: 6,
  },
  focusBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(15, 23, 42, 0.88)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
  },
  focusText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
});
