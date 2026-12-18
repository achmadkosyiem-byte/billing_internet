import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair, LocateFixed, Map as MapIcon, Satellite, Search } from 'lucide-react';
import type { NetworkNode } from '../types';
import { haversineMeters } from '../utils/fiberOptics';

interface LocationMapPickerProps {
  lat: number;
  lng: number;
  nodes: NetworkNode[];
  selectedOdpId: string;
  heightClassName?: string;
  onChangeLocation: (lat: number, lng: number, resolvedAddress?: string) => void;
  onSelectOdp?: (odpId: string) => void;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const LocationMapPicker: React.FC<LocationMapPickerProps> = ({
  lat,
  lng,
  nodes,
  selectedOdpId,
  heightClassName = 'h-80 sm:h-[400px]',
  onChangeLocation,
  onSelectOdp,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileGroupRef = useRef<L.LayerGroup | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);

  const [tileStyle, setTileStyle] = useState<'osm' | 'satellite'>('satellite');
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [resolvingAddr, setResolvingAddr] = useState(false);
  const [statusNote, setStatusNote] = useState('');

  const onChangeLocationRef = useRef(onChangeLocation);
  onChangeLocationRef.current = onChangeLocation;
  const onSelectOdpRef = useRef(onSelectOdp);
  onSelectOdpRef.current = onSelectOdp;

  const reverseGeocode = async (nextLat: number, nextLng: number) => {
    setResolvingAddr(true);
    setStatusNote('');
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
        String(nextLat)
      )}&lon=${encodeURIComponent(String(nextLng))}&accept-language=id`;
      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error('Reverse geocode gagal');
      const data = (await res.json()) as {
        display_name?: string;
        address?: {
          road?: string;
          hamlet?: string;
          neighbourhood?: string;
          suburb?: string;
          village?: string;
          city_district?: string;
          city?: string;
          town?: string;
          county?: string;
        };
      };
      const addr = data.address;
      const parts = [
        addr?.road,
        addr?.neighbourhood || addr?.hamlet,
        addr?.village || addr?.suburb,
        addr?.city_district,
        addr?.city || addr?.town || addr?.county,
      ].filter((v): v is string => Boolean(v && v.trim()));
      const formatted =
        parts.length > 0
          ? parts.join(', ').slice(0, 220)
          : (data.display_name || '').slice(0, 220);
      if (formatted) {
        onChangeLocationRef.current(nextLat, nextLng, formatted);
        setStatusNote('Alamat diambil otomatis dari peta.');
      }
    } catch {
      setStatusNote('Titik koordinat diperbarui (alamat dapat diketik manual).');
    } finally {
      setResolvingAddr(false);
    }
  };

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [lat, lng],
      zoom: 17,
      maxZoom: 20,
      zoomControl: true,
    });

    tileGroupRef.current = L.layerGroup().addTo(map);
    overlayGroupRef.current = L.layerGroup().addTo(map);

    map.on('click', (ev: L.LeafletMouseEvent) => {
      const nextLat = Number(ev.latlng.lat.toFixed(6));
      const nextLng = Number(ev.latlng.lng.toFixed(6));
      onChangeLocationRef.current(nextLat, nextLng);
      void reverseGeocode(nextLat, nextLng);
    });

    mapRef.current = map;

    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 180);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      observer = new ResizeObserver(() => {
        map.invalidateSize();
      });
      observer.observe(containerRef.current);
    }

    return () => {
      window.clearTimeout(timer);
      observer?.disconnect();
      map.remove();
      mapRef.current = null;
      tileGroupRef.current = null;
      overlayGroupRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch tiles (OSM / Esri Satellite)
  useEffect(() => {
    const group = tileGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (tileStyle === 'satellite') {
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 20, maxNativeZoom: 18 }
      ).addTo(group);
      L.tileLayer(
        'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 20, maxNativeZoom: 18, opacity: 0.85 }
      ).addTo(group);
    } else {
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 20,
        maxNativeZoom: 19,
      }).addTo(group);
    }
  }, [tileStyle]);

  // Render ODP pins, dropcore preview line, and draggable customer marker
  useEffect(() => {
    const group = overlayGroupRef.current;
    if (!group) return;
    group.clearLayers();

    const selectedOdp = selectedOdpId
      ? nodes.find((n) => n.id === selectedOdpId)
      : undefined;

    // Preview dropcore dashed line from selected ODP to Customer pin
    if (selectedOdp) {
      L.polyline(
        [
          [selectedOdp.lat, selectedOdp.lng],
          [lat, lng],
        ],
        {
          color: '#10b981',
          weight: 3,
          opacity: 0.9,
          dashArray: '6 5',
        }
      ).addTo(group);
    }

    // Existing ODP / ODC / AP / OLT markers
    for (const node of nodes) {
      if (node.type === 'SERVER') continue;
      const isSelected = node.id === selectedOdpId;
      const bg = isSelected
        ? '#0284c7'
        : node.type === 'OLT'
        ? '#0f172a'
        : node.type === 'ODC'
        ? '#0369a1'
        : node.type === 'AP'
        ? '#0d9488'
        : '#64748b';
      const ring = isSelected ? 'box-shadow:0 0 0 3px rgba(2,132,199,0.45);' : '';
      const icon = L.divIcon({
        className: 'iqomedia-picker-node',
        html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%);cursor:pointer;">
          <div style="padding:2px 6px;border-radius:5px;background:${bg};border:2px solid #ffffff;color:#ffffff;font-size:9px;font-weight:800;white-space:nowrap;${ring}">${escapeHtml(node.code)}</div>
        </div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      const marker = L.marker([node.lat, node.lng], {
        icon,
        zIndexOffset: isSelected ? 300 : 100,
      }).addTo(group);
      marker.on('click', (ev: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(ev);
        if (onSelectOdpRef.current) {
          onSelectOdpRef.current(node.id);
          setStatusNote(`ODP ${node.code} dipilih dari peta.`);
        }
      });
    }

    // Draggable Customer House Marker
    const custIcon = L.divIcon({
      className: 'iqomedia-picker-cust',
      html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-85%);cursor:grab;">
        <div style="padding:2px 7px;border-radius:9999px;background:#10b981;border:2px solid #ffffff;color:#ffffff;font-size:10px;font-weight:800;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.35);">Lokasi Rumah</div>
        <div style="width:12px;height:12px;margin-top:2px;border-radius:9999px;background:#059669;border:2.5px solid #ffffff;box-shadow:0 1px 4px rgba(0,0,0,0.4);"></div>
      </div>`,
      iconSize: [0, 0],
      iconAnchor: [0, 0],
    });

    const custMarker = L.marker([lat, lng], {
      icon: custIcon,
      draggable: true,
      zIndexOffset: 500,
    }).addTo(group);

    custMarker.on('dragend', () => {
      const pos = custMarker.getLatLng();
      const nextLat = Number(pos.lat.toFixed(6));
      const nextLng = Number(pos.lng.toFixed(6));
      onChangeLocationRef.current(nextLat, nextLng);
      void reverseGeocode(nextLat, nextLng);
    });
  }, [lat, lng, nodes, selectedOdpId]);

  const handleSearchAddress = async () => {
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    setStatusNote('');
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=id&q=${encodeURIComponent(
        q
      )}`;
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('Pencarian alamat gagal');
      const items = (await res.json()) as Array<{
        lat: string;
        lon: string;
        display_name: string;
      }>;
      if (!items.length) {
        setStatusNote('Lokasi tidak ditemukan. Coba kata kunci lebih spesifik atau klik langsung di peta.');
        return;
      }
      const first = items[0];
      const nextLat = Number(Number(first.lat).toFixed(6));
      const nextLng = Number(Number(first.lon).toFixed(6));
      onChangeLocation(nextLat, nextLng, first.display_name.slice(0, 220));
      mapRef.current?.flyTo([nextLat, nextLng], 18, { duration: 0.5 });
      setStatusNote('Lokasi ditemukan dan pin rumah dipindahkan.');
    } catch {
      setStatusNote('Tidak dapat mencari alamat otomatis. Silakan klik langsung pada peta.');
    } finally {
      setSearching(false);
    }
  };

  const handleUseGps = () => {
    if (!navigator.geolocation) {
      setStatusNote('Browser tidak mendukung GPS.');
      return;
    }
    setStatusNote('Mengambil lokasi GPS...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextLat = Number(pos.coords.latitude.toFixed(6));
        const nextLng = Number(pos.coords.longitude.toFixed(6));
        onChangeLocation(nextLat, nextLng);
        mapRef.current?.flyTo([nextLat, nextLng], 18, { duration: 0.5 });
        void reverseGeocode(nextLat, nextLng);
      },
      () => {
        setStatusNote('Izin GPS ditolak. Klik langsung titik rumah di peta.');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleFocusSelectedOdp = () => {
    const odp = selectedOdpId ? nodes.find((n) => n.id === selectedOdpId) : undefined;
    if (odp && mapRef.current) {
      mapRef.current.flyTo([odp.lat, odp.lng], 18, { duration: 0.5 });
    }
  };

  const selectedOdp = selectedOdpId ? nodes.find((n) => n.id === selectedOdpId) : undefined;
  const approxDistanceM = selectedOdp
    ? Math.round(haversineMeters({ lat: selectedOdp.lat, lng: selectedOdp.lng }, { lat, lng }))
    : null;

  return (
    <div className="space-y-2">
      {/* Search + Quick Actions */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleSearchAddress();
              }
            }}
            placeholder="Cari jalan / kelurahan di peta..."
            className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
          />
        </div>
        <button
          type="button"
          disabled={searching}
          onClick={() => void handleSearchAddress()}
          className="px-2.5 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50"
        >
          {searching ? 'Mencari...' : 'Cari'}
        </button>
        <button
          type="button"
          onClick={handleUseGps}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50"
        >
          <LocateFixed className="w-3.5 h-3.5 text-sky-600" />
          GPS
        </button>
        {selectedOdp && (
          <button
            type="button"
            onClick={handleFocusSelectedOdp}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-sky-50 border border-sky-200 text-sky-800 rounded-lg hover:bg-sky-100"
          >
            <Crosshair className="w-3.5 h-3.5" />
            Ke {selectedOdp.code}
          </button>
        )}
      </div>

      {/* Interactive Leaflet Map Container */}
      <div className={`relative isolate w-full ${heightClassName} rounded-lg overflow-hidden border border-slate-200 bg-slate-100`}>
        <div ref={containerRef} className="w-full h-full z-0 cursor-crosshair" />

        <div className="absolute top-2 right-2 z-[450] inline-flex items-center gap-1 p-0.5 bg-white/95 border border-slate-200 rounded-md shadow-sm text-[10px] font-medium">
          <button
            type="button"
            onClick={() => setTileStyle('osm')}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded ${
              tileStyle === 'osm' ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <MapIcon className="w-3 h-3" />
            Jalan
          </button>
          <button
            type="button"
            onClick={() => setTileStyle('satellite')}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded ${
              tileStyle === 'satellite' ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Satellite className="w-3 h-3" />
            Satelit
          </button>
        </div>

        <div className="absolute bottom-2 left-2 z-[450] px-2 py-1 rounded bg-slate-900/85 text-white text-[10px] font-mono">
          {lat.toFixed(6)}, {lng.toFixed(6)}
          {approxDistanceM !== null && selectedOdp
            ? ` · ~${approxDistanceM} m dari ${selectedOdp.code}`
            : ''}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <span>
          Klik titik rumah di peta (atau geser pin hijau). Klik pin ODP di peta untuk memilih ODP langsung.
        </span>
        {(resolvingAddr || statusNote) && (
          <span className="text-sky-700 font-medium">
            {resolvingAddr ? 'Mengambil alamat dari peta...' : statusNote}
          </span>
        )}
      </div>
    </div>
  );
};
