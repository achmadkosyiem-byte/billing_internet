import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  APIProvider,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { Layers, Plus, X } from 'lucide-react';
import type { Customer, NetworkNode, NodeType, SalesLead } from '../types';
import { createNetworkNode } from '../services/firestoreService';
import { formatRupiah } from '../utils/format';

interface NetworkMapViewProps {
  uid: string;
  isAdmin: boolean;
  nodes: NetworkNode[];
  customers: Customer[];
  salesLeads: SalesLead[];
}

type SelectedPin =
  | { kind: 'node'; item: NetworkNode }
  | { kind: 'customer'; item: Customer }
  | { kind: 'lead'; item: SalesLead }
  | null;

const DEFAULT_CENTER = { lat: -6.2312, lng: 106.8535 };

/**
 * Renders fiber backbone polylines and ODP/AP coverage circles imperatively
 * using useMap() and useRef so overlays stay clean without React state loops.
 */
function TopologyOverlays({
  nodes,
  customers,
  showFibers,
  showRadius,
}: {
  nodes: NetworkNode[];
  customers: Customer[];
  showFibers: boolean;
  showRadius: boolean;
}) {
  const map = useMap();
  const mapsLib = useMapsLibrary('maps');
  const polylinesRef = useRef<Array<{ setMap: (target: unknown) => void }>>([]);
  const circlesRef = useRef<Array<{ setMap: (target: unknown) => void }>>([]);

  useEffect(() => {
    // Clean up previous overlays
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];
    circlesRef.current.forEach((c) => c.setMap(null));
    circlesRef.current = [];

    if (!map || !mapsLib) return;

    const nodeLookup: Record<string, NetworkNode> = {};
    for (const n of nodes) {
      nodeLookup[n.id] = n;
    }

    if (showFibers) {
      // Backbone links: parentNode -> childNode
      for (const node of nodes) {
        if (node.parentNodeId && nodeLookup[node.parentNodeId]) {
          const parent = nodeLookup[node.parentNodeId];
          const line = new mapsLib.Polyline({
            path: [
              { lat: parent.lat, lng: parent.lng },
              { lat: node.lat, lng: node.lng },
            ],
            strokeColor: '#0284c7',
            strokeOpacity: 0.85,
            strokeWeight: 3,
            map,
          });
          polylinesRef.current.push(line);
        }
      }

      // Dropcore links: ODP -> customer
      for (const cust of customers) {
        const odp = nodeLookup[cust.odpId];
        if (odp) {
          const line = new mapsLib.Polyline({
            path: [
              { lat: odp.lat, lng: odp.lng },
              { lat: cust.lat, lng: cust.lng },
            ],
            strokeColor: cust.billingStatus === 'isolir' ? '#dc2626' : '#16a34a',
            strokeOpacity: 0.65,
            strokeWeight: 1.5,
            map,
          });
          polylinesRef.current.push(line);
        }
      }
    }

    if (showRadius) {
      for (const node of nodes) {
        if (node.coverageRadiusM > 0) {
          const circle = new mapsLib.Circle({
            center: { lat: node.lat, lng: node.lng },
            radius: node.coverageRadiusM,
            strokeColor: node.type === 'OLT' ? '#0f172a' : '#0284c7',
            strokeOpacity: 0.35,
            strokeWeight: 1,
            fillColor: node.type === 'OLT' ? '#0f172a' : '#0284c7',
            fillOpacity: 0.08,
            clickable: false,
            map,
          });
          circlesRef.current.push(circle);
        }
      }
    }

    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      circlesRef.current.forEach((c) => c.setMap(null));
      circlesRef.current = [];
    };
  }, [map, mapsLib, nodes, customers, showFibers, showRadius]);

  return null;
}

export const NetworkMapView: React.FC<NetworkMapViewProps> = ({
  uid,
  isAdmin,
  nodes,
  customers,
  salesLeads,
}) => {
  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';

  const [showNodes, setShowNodes] = useState(true);
  const [showCustomers, setShowCustomers] = useState(true);
  const [showLeads, setShowLeads] = useState(true);
  const [showFibers, setShowFibers] = useState(true);
  const [showRadius, setShowRadius] = useState(true);
  const [selectedPin, setSelectedPin] = useState<SelectedPin>(null);

  // Add Node Modal state
  const [addingMode, setAddingMode] = useState(false);
  const [showNodeModal, setShowNodeModal] = useState(false);
  const [nodeCode, setNodeCode] = useState('');
  const [nodeName, setNodeName] = useState('');
  const [nodeType, setNodeType] = useState<NodeType>('ODP');
  const [nodeArea, setNodeArea] = useState('RW 05');
  const [nodeCapacity, setNodeCapacity] = useState(8);
  const [nodeLat, setNodeLat] = useState(DEFAULT_CENTER.lat);
  const [nodeLng, setNodeLng] = useState(DEFAULT_CENTER.lng);
  const [nodeParent, setNodeParent] = useState('');
  const [savingNode, setSavingNode] = useState(false);

  const mapCenter = useMemo(() => {
    if (nodes.length > 0) {
      return { lat: nodes[0].lat, lng: nodes[0].lng };
    }
    return DEFAULT_CENTER;
  }, [nodes]);

  const handleSaveNode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nodeCode.trim() || !nodeName.trim()) return;
    setSavingNode(true);
    try {
      await createNetworkNode(uid, {
        code: nodeCode.trim(),
        name: nodeName.trim(),
        type: nodeType,
        lat: Number(nodeLat),
        lng: Number(nodeLng),
        parentNodeId: nodeParent || undefined,
        capacityPorts: Number(nodeCapacity),
        usedPorts: 0,
        status: 'online',
        coverageRadiusM: nodeType === 'OLT' ? 450 : nodeType === 'ODC' ? 220 : 120,
        area: nodeArea.trim(),
      });
      setShowNodeModal(false);
      setAddingMode(false);
      setNodeCode('');
      setNodeName('');
    } finally {
      setSavingNode(false);
    }
  };

  if (!apiKey) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
        <h3 className="text-base font-semibold text-slate-900">Google Maps API Key Belum Tersedia</h3>
        <p className="text-sm text-slate-500">
          Pastikan `VITE_GOOGLE_MAPS_API_KEY` sudah dikonfigurasi di pengaturan applet untuk memuat peta topologi RT-RW Net.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Map Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
            <Layers className="w-4 h-4 text-slate-400" />
            Layer Peta:
          </span>
          {(
            [
              { label: `Node (${nodes.length})`, active: showNodes, toggle: () => setShowNodes((v) => !v) },
              { label: `Pelanggan (${customers.length})`, active: showCustomers, toggle: () => setShowCustomers((v) => !v) },
              { label: `Prospek Sales (${salesLeads.length})`, active: showLeads, toggle: () => setShowLeads((v) => !v) },
              { label: 'Jalur Fiber', active: showFibers, toggle: () => setShowFibers((v) => !v) },
              { label: 'Radius Cakupan', active: showRadius, toggle: () => setShowRadius((v) => !v) },
            ] as const
          ).map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={item.toggle}
              className={`px-3 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                item.active
                  ? 'bg-sky-50 border-sky-200 text-sky-800'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {isAdmin && (
          <div className="flex items-center gap-2">
            {addingMode ? (
              <span className="text-xs font-medium text-sky-700">
                Klik lokasi di peta untuk menentukan titik ODP/AP baru...
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => {
                setAddingMode((v) => !v);
                setNodeParent(nodes[0]?.id || '');
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                addingMode
                  ? 'bg-slate-800 text-white'
                  : 'bg-sky-600 text-white hover:bg-sky-700'
              }`}
            >
              <Plus className="w-4 h-4" />
              {addingMode ? 'Batal Pilih Lokasi' : 'Tambah ODP / Node'}
            </button>
          </div>
        )}
      </div>

      {/* Map Viewport (explicit height required per CF2) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden h-[560px] w-full relative">
        <APIProvider apiKey={apiKey} libraries={['marker', 'maps']} language="id" region="ID">
          <GoogleMap
            mapId="DEMO_MAP_ID"
            defaultCenter={mapCenter}
            defaultZoom={16}
            gestureHandling="greedy"
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            style={{ width: '100%', height: '100%' }}
            onClick={(ev) => {
              if (addingMode && ev.detail.latLng) {
                setNodeLat(Number(ev.detail.latLng.lat.toFixed(6)));
                setNodeLng(Number(ev.detail.latLng.lng.toFixed(6)));
                setShowNodeModal(true);
              } else {
                setSelectedPin(null);
              }
            }}
          >
            <TopologyOverlays
              nodes={nodes}
              customers={customers}
              showFibers={showFibers}
              showRadius={showRadius}
            />

            {showNodes &&
              nodes.map((node) => (
                <AdvancedMarker
                  key={node.id}
                  position={{ lat: node.lat, lng: node.lng }}
                  title={`${node.code} - ${node.name}`}
                  onClick={() => setSelectedPin({ kind: 'node', item: node })}
                >
                  <Pin
                    background={
                      node.type === 'OLT'
                        ? '#0f172a'
                        : node.status === 'warning'
                        ? '#d97706'
                        : '#0284c7'
                    }
                    borderColor="#ffffff"
                    glyphColor="#ffffff"
                    glyphText={node.type}
                    scale={node.type === 'OLT' ? 1.2 : 1.0}
                  />
                </AdvancedMarker>
              ))}

            {showCustomers &&
              customers.map((cust) => (
                <AdvancedMarker
                  key={cust.id}
                  position={{ lat: cust.lat, lng: cust.lng }}
                  title={`${cust.fullName} (${cust.billingStatus})`}
                  onClick={() => setSelectedPin({ kind: 'customer', item: cust })}
                >
                  <div
                    className={`w-4 h-4 rounded-full border-2 border-white shadow-sm ${
                      cust.billingStatus === 'lunas'
                        ? 'bg-emerald-600'
                        : cust.billingStatus === 'belum_bayar'
                        ? 'bg-amber-500'
                        : 'bg-red-600'
                    }`}
                  />
                </AdvancedMarker>
              ))}

            {showLeads &&
              salesLeads
                .filter((l) => l.stage !== 'batal' && l.stage !== 'aktif')
                .map((lead) => (
                  <AdvancedMarker
                    key={lead.id}
                    position={{ lat: lead.lat, lng: lead.lng }}
                    title={`Prospek: ${lead.prospectName}`}
                    onClick={() => setSelectedPin({ kind: 'lead', item: lead })}
                  >
                    <div className="px-2 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-900 border border-amber-400 rounded shadow-xs whitespace-nowrap">
                      Prospek
                    </div>
                  </AdvancedMarker>
                ))}

            {selectedPin && (
              <InfoWindow
                position={{
                  lat: selectedPin.item.lat,
                  lng: selectedPin.item.lng,
                }}
                onCloseClick={() => setSelectedPin(null)}
                maxWidth={260}
              >
                <div className="p-1 text-xs space-y-1 text-slate-800">
                  {selectedPin.kind === 'node' && (
                    <>
                      <div className="font-mono font-semibold text-sky-800">
                        {selectedPin.item.code} ({selectedPin.item.type})
                      </div>
                      <div className="font-semibold text-slate-900">{selectedPin.item.name}</div>
                      <div>Area: {selectedPin.item.area}</div>
                      <div className="tabular-nums">
                        Port Terpakai: {selectedPin.item.usedPorts} / {selectedPin.item.capacityPorts}
                      </div>
                      <div>Status: {selectedPin.item.status.toUpperCase()}</div>
                    </>
                  )}
                  {selectedPin.kind === 'customer' && (
                    <>
                      <div className="font-mono font-semibold text-slate-600">
                        {selectedPin.item.customerCode}
                      </div>
                      <div className="font-semibold text-slate-900">{selectedPin.item.fullName}</div>
                      <div>{selectedPin.item.address}</div>
                      <div>Paket: {selectedPin.item.packageName}</div>
                      <div>
                        Tagihan: {formatRupiah(selectedPin.item.monthlyFee)} (
                        {selectedPin.item.billingStatus.replace('_', ' ')})
                      </div>
                    </>
                  )}
                  {selectedPin.kind === 'lead' && (
                    <>
                      <div className="font-semibold text-amber-800">Prospek PSB ({selectedPin.item.stage})</div>
                      <div className="font-semibold text-slate-900">{selectedPin.item.prospectName}</div>
                      <div>Paket: {selectedPin.item.packageName}</div>
                      <div>Sales: {selectedPin.item.salesRepName}</div>
                      <div>Catatan: {selectedPin.item.notes}</div>
                    </>
                  )}
                </div>
              </InfoWindow>
            )}
          </GoogleMap>
        </APIProvider>
      </div>

      {/* Legend Bar */}
      <div className="flex flex-wrap items-center gap-5 text-xs text-slate-600 px-1">
        <span>Keterangan:</span>
        <span>Biru / Hitam = Infrastruktur OLT, ODC, ODP, AP</span>
        <span aria-hidden="true">·</span>
        <span>Hijau = Pelanggan Lunas</span>
        <span aria-hidden="true">·</span>
        <span>Kuning = Belum Bayar / Prospek</span>
        <span aria-hidden="true">·</span>
        <span>Merah = Terisolir</span>
      </div>

      {/* Modal Tambah Node */}
      {showNodeModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Tambah Node Jaringan Baru</h3>
              <button
                type="button"
                onClick={() => setShowNodeModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveNode(e)} className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Kode Node</label>
                  <input
                    required
                    type="text"
                    value={nodeCode}
                    onChange={(e) => setNodeCode(e.target.value)}
                    placeholder="ODP-RT05-03"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Tipe</label>
                  <select
                    value={nodeType}
                    onChange={(e) => setNodeType(e.target.value as NodeType)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-xs"
                  >
                    <option value="ODP">ODP (Tiang Distribusi)</option>
                    <option value="ODC">ODC (Kabinet)</option>
                    <option value="OLT">OLT (Server Pusat)</option>
                    <option value="AP">AP (Wireless Sector)</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nama Lokasi</label>
                <input
                  required
                  type="text"
                  value={nodeName}
                  onChange={(e) => setNodeName(e.target.value)}
                  placeholder="Tiang ODP Gang Anggrek"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Area / RW</label>
                  <input
                    type="text"
                    value={nodeArea}
                    onChange={(e) => setNodeArea(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Kapasitas Port</label>
                  <input
                    type="number"
                    min={1}
                    max={256}
                    value={nodeCapacity}
                    onChange={(e) => setNodeCapacity(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Uplink dari Node</label>
                <select
                  value={nodeParent}
                  onChange={(e) => setNodeParent(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-xs"
                >
                  <option value="">Tidak ada (Root)</option>
                  {nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.code} — {n.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs font-mono text-slate-600">
                <div>Lat: {nodeLat}</div>
                <div>Lng: {nodeLng}</div>
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNodeModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingNode}
                  className="px-4 py-2 text-xs font-medium text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50"
                >
                  {savingNode ? 'Menyimpan...' : 'Simpan Node'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
