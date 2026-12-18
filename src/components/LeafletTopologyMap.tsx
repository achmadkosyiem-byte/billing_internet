import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Check,
  Crosshair,
  GitBranch,
  Link2,
  Map as MapIcon,
  Pencil,
  Plus,
  Route,
  Satellite,
  Trash2,
  Unlink,
  UserPlus,
  X,
  ZapOff,
} from 'lucide-react';
import type { Customer, MikrotikRouter, NetworkNode, NodeType, SalesLead } from '../types';
import { formatRupiah } from '../utils/format';
import {
  CABLE_ROLE_LABELS,
  calculatePathLengthMeters,
  countJointClosures,
  getCoreColorHex,
  getOpticalSignalGrade,
  haversineMeters,
  parseCableMeta,
  parseCableWaypoints,
  type CustomerOpticalEstimate,
  type LatLngPoint,
  type NodeOpticalEstimate,
} from '../utils/fiberOptics';

export type MapTileStyle = 'osm' | 'satellite' | 'clean';

export type LeafletSelectedPin =
  | { kind: 'node'; item: NetworkNode }
  | { kind: 'customer'; item: Customer }
  | { kind: 'lead'; item: SalesLead }
  | { kind: 'target'; item: { lat: number; lng: number; label: string } }
  | {
      kind: 'closure';
      item: {
        nodeId: string;
        segmentLabel: string;
        code: string;
        cores: string;
        lat: number;
        lng: number;
      };
    }
  | null;

export type LeafletSelectedCable =
  | {
      kind: 'node';
      nodeId: string;
      label: string;
      lengthMeters: number;
      waypointCount: number;
      closureCount?: number;
      lat: number;
      lng: number;
      rxNote: string;
    }
  | {
      kind: 'customer';
      customerId: string;
      label: string;
      lengthMeters: number;
      waypointCount: number;
      closureCount?: number;
      lat: number;
      lng: number;
      rxNote: string;
    }
  | null;

export type LeafletEditingCable =
  | {
      kind: 'node' | 'customer';
      targetId: string;
      label: string;
      start: LatLngPoint;
      end: LatLngPoint;
      waypoints: LatLngPoint[];
      syncSeq: number;
    }
  | null;

interface LeafletTopologyMapProps {
  defaultCenter: LatLngPoint;
  focusSeq: number;
  focusLat: number;
  focusLng: number;
  focusZoom: number;
  fitAllSeq: number;
  boundsNorth: number;
  boundsSouth: number;
  boundsEast: number;
  boundsWest: number;
  hasBounds: boolean;
  nodes: NetworkNode[];
  customers: Customer[];
  salesLeads: SalesLead[];
  nodeLookup: Record<string, NetworkNode>;
  routerLookup: Record<string, MikrotikRouter>;
  nodeOpticsMap: Record<string, NodeOpticalEstimate>;
  customerOpticsMap: Record<string, CustomerOpticalEstimate>;
  childNodeCountByParent: Record<string, number>;
  customerCountByNode: Record<string, number>;
  showNodes: boolean;
  showCustomers: boolean;
  showLeads: boolean;
  showFibers: boolean;
  showRadius: boolean;
  visibleNodeIds?: Set<string> | null;
  visibleCustomerIds?: Set<string> | null;
  highlightedNodeIds?: Set<string> | null;
  highlightedCustomerId?: string | null;
  impactedNodeIds?: Set<string> | null;
  impactedCustomerIds?: Set<string> | null;
  measureMode?: boolean;
  measurePoints?: LatLngPoint[];
  focusedTarget: { lat: number; lng: number; label: string } | null;
  selectedPin: LeafletSelectedPin;
  selectedCable: LeafletSelectedCable;
  editingCable: LeafletEditingCable;
  addingMode: boolean;
  isAdmin: boolean;
  confirmDeleteNodeId: string | null;
  deletingNodeId: string | null;
  confirmUnlinkCustomerId: string | null;
  onSelectPin: (pin: LeafletSelectedPin) => void;
  onSelectCable: (cable: LeafletSelectedCable) => void;
  onMapClickLatLng: (pt: LatLngPoint) => void;
  onSyncEditingWaypoints: (waypoints: LatLngPoint[]) => void;
  onOpenEditNode: (node: NetworkNode) => void;
  onOpenCreateNode: (type: NodeType, coords: LatLngPoint) => void;
  onSpawnChildNode?: (parent: NetworkNode, childType: NodeType) => void;
  onQuickAttachCustomer?: (odpNode: NetworkNode) => void;
  onTraceTarget?: (
    target: { kind: 'node'; nodeId: string } | { kind: 'customer'; customer: Customer }
  ) => void;
  onSimulateOutage?: (nodeId: string, ponPort?: string) => void;
  onDeleteNode: (node: NetworkNode) => void;
  onConfirmDeleteNode: (id: string | null) => void;
  onStartEditNodeCable: (node: NetworkNode) => void;
  onStartEditCustomerCable: (customer: Customer) => void;
  onOpenEditCustomer: (customer: Customer) => void;
  onUnlinkCustomer: (customerId: string) => void;
  onConfirmUnlinkCustomer: (id: string | null) => void;
  onClearFocusedTarget: () => void;
  onTriggerFocus: (lat: number, lng: number, zoom: number) => void;
}

const SHORT_LABELS: Record<NodeType, string> = {
  SERVER: 'SRV',
  OLT: 'OLT',
  ODC: 'ODC',
  ODP: 'ODP',
  AP: 'AP',
  MC: 'MC',
};

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getNodeColor(node: NetworkNode): string {
  if (node.status === 'offline') return '#dc2626';
  if (node.status === 'warning') return '#d97706';
  switch (node.type) {
    case 'SERVER':
      return '#7c3aed';
    case 'OLT':
      return '#0f172a';
    case 'ODC':
      return '#0369a1';
    case 'MC':
      return '#ea580c';
    case 'AP':
      return '#0d9488';
    default:
      return '#0284c7';
  }
}

export const LeafletTopologyMap: React.FC<LeafletTopologyMapProps> = ({
  defaultCenter,
  focusSeq,
  focusLat,
  focusLng,
  focusZoom,
  fitAllSeq,
  boundsNorth,
  boundsSouth,
  boundsEast,
  boundsWest,
  hasBounds,
  nodes,
  customers,
  salesLeads,
  nodeLookup,
  routerLookup,
  nodeOpticsMap,
  customerOpticsMap,
  childNodeCountByParent,
  customerCountByNode,
  showNodes,
  showCustomers,
  showLeads,
  showFibers,
  showRadius,
  visibleNodeIds = null,
  visibleCustomerIds = null,
  highlightedNodeIds = null,
  highlightedCustomerId = null,
  impactedNodeIds = null,
  impactedCustomerIds = null,
  measureMode = false,
  measurePoints = [],
  focusedTarget,
  selectedPin,
  selectedCable,
  editingCable,
  addingMode,
  isAdmin,
  confirmDeleteNodeId,
  deletingNodeId,
  confirmUnlinkCustomerId,
  onSelectPin,
  onSelectCable,
  onMapClickLatLng,
  onSyncEditingWaypoints,
  onOpenEditNode,
  onOpenCreateNode,
  onSpawnChildNode,
  onQuickAttachCustomer,
  onTraceTarget,
  onSimulateOutage,
  onDeleteNode,
  onConfirmDeleteNode,
  onStartEditNodeCable,
  onStartEditCustomerCable,
  onOpenEditCustomer,
  onUnlinkCustomer,
  onConfirmUnlinkCustomer,
  onClearFocusedTarget,
  onTriggerFocus,
}) => {
  const [tileStyle, setTileStyle] = useState<MapTileStyle>('satellite');

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileGroupRef = useRef<L.LayerGroup | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);
  const editGroupRef = useRef<L.LayerGroup | null>(null);

  // Latest callbacks for imperative Leaflet listeners
  const clickHandlerRef = useRef(onMapClickLatLng);
  clickHandlerRef.current = onMapClickLatLng;
  const addingOrEditingRef = useRef(false);
  addingOrEditingRef.current = Boolean(addingMode || editingCable || measureMode);
  const selectPinRef = useRef(onSelectPin);
  selectPinRef.current = onSelectPin;
  const selectCableRef = useRef(onSelectCable);
  selectCableRef.current = onSelectCable;
  const syncWaypointsRef = useRef(onSyncEditingWaypoints);
  syncWaypointsRef.current = onSyncEditingWaypoints;

  // 1. Initialize Leaflet Map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [defaultCenter.lat, defaultCenter.lng],
      zoom: 16,
      maxZoom: 20,
      zoomControl: true,
    });

    tileGroupRef.current = L.layerGroup().addTo(map);
    overlayGroupRef.current = L.layerGroup().addTo(map);
    editGroupRef.current = L.layerGroup().addTo(map);

    map.on('click', (ev: L.LeafletMouseEvent) => {
      if (addingOrEditingRef.current) {
        clickHandlerRef.current({
          lat: Number(ev.latlng.lat.toFixed(6)),
          lng: Number(ev.latlng.lng.toFixed(6)),
        });
      } else {
        selectPinRef.current(null);
        selectCableRef.current(null);
      }
    });

    mapRef.current = map;

    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 150);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      observer = new ResizeObserver(() => {
        map.invalidateSize();
      });
      observer.observe(containerRef.current);
    }

    return () => {
      window.clearTimeout(resizeTimer);
      observer?.disconnect();
      map.remove();
      mapRef.current = null;
      tileGroupRef.current = null;
      overlayGroupRef.current = null;
      editGroupRef.current = null;
    };
  }, [defaultCenter.lat, defaultCenter.lng]);

  // 2. Switch keyless base tile layers (OSM / Esri Satellite / Carto Light)
  useEffect(() => {
    const group = tileGroupRef.current;
    if (!group) return;
    group.clearLayers();

    if (tileStyle === 'satellite') {
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: 'Tiles &copy; Esri &mdash; World Imagery',
          maxZoom: 20,
          maxNativeZoom: 18,
        }
      ).addTo(group);
      L.tileLayer(
        'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 20,
          maxNativeZoom: 18,
          opacity: 0.85,
        }
      ).addTo(group);
    } else if (tileStyle === 'clean') {
      L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
        attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
        subdomains: 'abcd',
        maxZoom: 20,
        maxNativeZoom: 19,
      }).addTo(group);
    } else {
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 20,
        maxNativeZoom: 19,
      }).addTo(group);
    }
  }, [tileStyle]);

  // 3. Camera focus & fitBounds controller
  useEffect(() => {
    const map = mapRef.current;
    if (!map || focusSeq === 0) return;
    map.flyTo([focusLat, focusLng], Math.min(20, Math.max(5, focusZoom)), {
      duration: 0.55,
    });
  }, [focusSeq, focusLat, focusLng, focusZoom]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || fitAllSeq === 0 || !hasBounds) return;
    const sw = L.latLng(boundsSouth, boundsWest);
    const ne = L.latLng(boundsNorth, boundsEast);
    if (sw.equals(ne)) {
      map.flyTo(sw, 17, { duration: 0.5 });
    } else {
      map.fitBounds(L.latLngBounds(sw, ne), { padding: [48, 48], maxZoom: 18 });
    }
  }, [fitAllSeq, hasBounds, boundsNorth, boundsSouth, boundsEast, boundsWest]);

  // 4. Cursor feedback for adding node / editing cable / measure ruler
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.style.cursor = addingMode || editingCable || measureMode ? 'crosshair' : '';
  }, [addingMode, editingCable, measureMode]);

  // 5. Render topology layers (radius, fiber polylines, markers)
  useEffect(() => {
    const group = overlayGroupRef.current;
    if (!group) return;
    group.clearLayers();

    // 5. Render topology layers (radius, fiber polylines, markers, trace & measure)
    const isNodeVisible = (id: string) => !visibleNodeIds || visibleNodeIds.has(id);
    const isCustVisible = (id: string) => !visibleCustomerIds || visibleCustomerIds.has(id);

    // Coverage Radius Circles
    if (showRadius) {
      for (const node of nodes) {
        if (!isNodeVisible(node.id)) continue;
        const color = getNodeColor(node);
        L.circle([node.lat, node.lng], {
          radius: Math.max(20, node.coverageRadiusM || 120),
          color,
          weight: 1.5,
          opacity: 0.4,
          fillColor: color,
          fillOpacity: 0.07,
          dashArray: '5 5',
          interactive: false,
        }).addTo(group);
      }
    }

    // Fiber Cables: Node -> Parent
    if (showFibers) {
      for (const node of nodes) {
        if (!node.parentNodeId) continue;
        if (!isNodeVisible(node.id) && !isNodeVisible(node.parentNodeId)) continue;
        if (editingCable?.kind === 'node' && editingCable.targetId === node.id) continue;
        const parent = nodeLookup[node.parentNodeId];
        if (!parent) continue;

        const wps = parseCableWaypoints(node.cableWaypoints);
        const meta = parseCableMeta(node.cableWaypoints);
        const pathPts: LatLngPoint[] = [
          { lat: parent.lat, lng: parent.lng },
          ...wps,
          { lat: node.lat, lng: node.lng },
        ];
        const isBackbone =
          meta.role === 'backbone' ||
          node.type === 'OLT' ||
          node.type === 'ODC' ||
          parent.type === 'SERVER';
        const isMcLink = meta.role === 'mc_link' || node.type === 'MC' || parent.type === 'MC';
        const baseColor = meta.tubeColor
          ? getCoreColorHex(meta.tubeColor)
          : isMcLink
          ? '#ea580c'
          : isBackbone
          ? '#0369a1'
          : '#0284c7';

        const isTracedSeg = Boolean(
          highlightedNodeIds &&
            highlightedNodeIds.has(node.id) &&
            highlightedNodeIds.has(parent.id)
        );
        const isImpactedSeg = Boolean(
          impactedNodeIds && impactedNodeIds.has(node.id)
        );
        const dimOther =
          (highlightedNodeIds && !isTracedSeg) ||
          (impactedNodeIds && !isImpactedSeg);

        const lenM = calculatePathLengthMeters(
          { lat: parent.lat, lng: parent.lng },
          wps,
          { lat: node.lat, lng: node.lng }
        );
        const optics = nodeOpticsMap[node.id];

        if (isTracedSeg || isImpactedSeg) {
          L.polyline(
            pathPts.map((p) => [p.lat, p.lng] as [number, number]),
            {
              color: isImpactedSeg ? '#ef4444' : '#22d3ee',
              weight: 8,
              opacity: 0.45,
              interactive: false,
            }
          ).addTo(group);
        }

        const line = L.polyline(
          pathPts.map((p) => [p.lat, p.lng] as [number, number]),
          {
            color: isImpactedSeg ? '#dc2626' : baseColor,
            weight: isTracedSeg || isImpactedSeg ? 4.5 : isBackbone ? 4 : 3,
            opacity: dimOther ? 0.25 : 0.92,
            dashArray: meta.installType === 'Tanam' ? '10 4' : undefined,
          }
        ).addTo(group);

        const jcCount = countJointClosures(wps);
        const portTag = node.uplinkPortLabel ? ` [${node.uplinkPortLabel}]` : '';
        const segmentLabel = `${parent.code}${portTag} → ${node.code}`;

        line.on('click', (ev: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(ev);
          const mid = pathPts[Math.floor(pathPts.length / 2)] || pathPts[0];
          const specParts = [
            meta.cableCode ? `Kode ${meta.cableCode}` : null,
            meta.cores || null,
            meta.tubeColor ? `Tube ${meta.tubeColor}` : null,
            meta.installType || null,
            meta.slackMeters ? `Slack +${meta.slackMeters}m` : null,
          ].filter(Boolean);
          const optText = optics
            ? `Masuk ${optics.incomingDbm} dBm · Drop ${optics.dropPortDbm} dBm (${optics.splitterSummary})`
            : 'Kabel feeder / distribusi fiber';
          onSelectPin(null);
          onSelectCable({
            kind: 'node',
            nodeId: node.id,
            label: segmentLabel,
            lengthMeters: lenM,
            waypointCount: wps.length,
            closureCount: jcCount,
            lat: mid.lat,
            lng: mid.lng,
            rxNote: specParts.length > 0 ? `${specParts.join(' · ')} — ${optText}` : optText,
          });
        });

        // Render Joint Closure (JC) markers
        let jcSeq = 0;
        for (const wp of wps) {
          if (!wp.isClosure) continue;
          jcSeq += 1;
          const jcCode = wp.closureCode?.trim() || `JC-${jcSeq}`;
          const jcCores = wp.closureCores?.trim() || '';
          const jcLabelHtml = escapeHtml(jcCode);
          const jcCoreHtml = jcCores ? escapeHtml(jcCores) : '';
          const jcIcon = L.divIcon({
            className: 'iqomedia-jc-pin',
            html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%);opacity:${dimOther ? 0.45 : 1};">
              <div style="padding:2px 6px;border-radius:4px;background:#4338ca;border:2px solid #ffffff;color:#ffffff;font-size:9px;font-weight:800;letter-spacing:0.04em;box-shadow:0 2px 5px rgba(15,23,42,0.45);white-space:nowrap;">JC</div>
              <div style="margin-top:2px;padding:0 5px;border-radius:3px;background:rgba(30,27,75,0.92);color:#e0e7ff;font-size:9px;font-weight:600;white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,0.3);">${jcLabelHtml}${jcCoreHtml ? ` · ${jcCoreHtml}` : ''}</div>
            </div>`,
            iconSize: [0, 0],
            iconAnchor: [0, 0],
          });
          const jcMarker = L.marker([wp.lat, wp.lng], {
            icon: jcIcon,
            zIndexOffset: 240,
          }).addTo(group);
          jcMarker.on('click', (ev: L.LeafletMouseEvent) => {
            L.DomEvent.stopPropagation(ev);
            onConfirmDeleteNode(null);
            onConfirmUnlinkCustomer(null);
            onSelectCable(null);
            onSelectPin({
              kind: 'closure',
              item: {
                nodeId: node.id,
                segmentLabel,
                code: jcCode,
                cores: jcCores || 'Tidak ditentukan',
                lat: wp.lat,
                lng: wp.lng,
              },
            });
          });
        }
      }

      // Fiber Cables: Customer -> ODP
      for (const cust of customers) {
        if (!cust.odpId) continue;
        if (!isCustVisible(cust.id)) continue;
        if (editingCable?.kind === 'customer' && editingCable.targetId === cust.id) continue;
        const odp = nodeLookup[cust.odpId];
        if (!odp || !isNodeVisible(odp.id)) continue;

        const wps = parseCableWaypoints(cust.cableWaypoints);
        const pathPts: LatLngPoint[] = [
          { lat: odp.lat, lng: odp.lng },
          ...wps,
          { lat: cust.lat, lng: cust.lng },
        ];
        const color =
          cust.billingStatus === 'isolir'
            ? '#ef4444'
            : cust.billingStatus === 'belum_bayar'
            ? '#f59e0b'
            : '#10b981';

        const isTracedCust = highlightedCustomerId === cust.id;
        const isImpactedCust = Boolean(impactedCustomerIds && impactedCustomerIds.has(cust.id));
        const dimCust =
          (highlightedNodeIds && !isTracedCust) ||
          (impactedNodeIds && !isImpactedCust);

        const lenM = calculatePathLengthMeters(
          { lat: odp.lat, lng: odp.lng },
          wps,
          { lat: cust.lat, lng: cust.lng }
        );
        const cOpt = customerOpticsMap[cust.id];

        if (isTracedCust || isImpactedCust) {
          L.polyline(
            pathPts.map((p) => [p.lat, p.lng] as [number, number]),
            {
              color: isImpactedCust ? '#ef4444' : '#22d3ee',
              weight: 6.5,
              opacity: 0.45,
              interactive: false,
            }
          ).addTo(group);
        }

        const line = L.polyline(
          pathPts.map((p) => [p.lat, p.lng] as [number, number]),
          {
            color: isImpactedCust ? '#dc2626' : color,
            weight: isTracedCust || isImpactedCust ? 3.5 : 2.5,
            opacity: dimCust ? 0.25 : 0.88,
            dashArray: '6 5',
          }
        ).addTo(group);

        line.on('click', (ev: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(ev);
          const mid = pathPts[Math.floor(pathPts.length / 2)] || pathPts[0];
          onSelectPin(null);
          onSelectCable({
            kind: 'customer',
            customerId: cust.id,
            label: `${odp.code} → ${cust.customerCode}`,
            lengthMeters: lenM,
            waypointCount: wps.length,
            lat: mid.lat,
            lng: mid.lng,
            rxNote: cOpt?.linked
              ? `Est. Rx ONT ${cOpt.estimatedRxDbm} dBm (${cOpt.odpSplitterSummary})`
              : 'Kabel dropcore pelanggan',
          });
        });
      }
    }

    // Sales Leads
    if (showLeads) {
      for (const lead of salesLeads) {
        if (lead.stage === 'batal' || lead.stage === 'aktif') continue;
        const icon = L.divIcon({
          className: 'iqomedia-map-pin',
          html: `<div style="display:inline-flex;align-items:center;justify-content:center;padding:2px 6px;border-radius:5px;background:#fef3c7;border:1.5px solid #f59e0b;color:#92400e;font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,0.25);">Prospek</div>`,
          iconSize: [52, 20],
          iconAnchor: [26, 10],
        });
        const marker = L.marker([lead.lat, lead.lng], { icon }).addTo(group);
        marker.on('click', (ev: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(ev);
          onSelectCable(null);
          onSelectPin({ kind: 'lead', item: lead });
        });
      }
    }

    // Customer Markers
    if (showCustomers) {
      for (const cust of customers) {
        if (!isCustVisible(cust.id)) continue;
        const isHotspotBulanan = cust.serviceType === 'hotspot_rumahan';
        const fill =
          cust.billingStatus === 'lunas'
            ? '#10b981'
            : cust.billingStatus === 'belum_bayar'
            ? '#f59e0b'
            : '#ef4444';
        const isTraced = highlightedCustomerId === cust.id;
        const isImpacted = Boolean(impactedCustomerIds && impactedCustomerIds.has(cust.id));
        const dim = (highlightedNodeIds && !isTraced) || (impactedNodeIds && !isImpacted);
        const borderCol = isImpacted
          ? '#dc2626'
          : isTraced
          ? '#22d3ee'
          : isHotspotBulanan
          ? '#0284c7'
          : '#ffffff';
        const codeHtml = escapeHtml(cust.customerCode);
        const typeTagHtml = isHotspotBulanan
          ? '<span style="margin-left:3px;padding:0 3px;border-radius:2px;background:#0284c7;color:#ffffff;font-size:8px;font-weight:700;">HS</span>'
          : '';
        const icon = L.divIcon({
          className: 'iqomedia-map-pin',
          html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%);opacity:${dim ? 0.35 : 1};">
            <div style="width:14px;height:14px;border-radius:${isHotspotBulanan ? '4px' : '9999px'};background:${fill};border:2.5px solid ${borderCol};box-shadow:0 1px 4px rgba(0,0,0,0.4);"></div>
            <div style="margin-top:2px;padding:0 4px;border-radius:3px;background:rgba(15,23,42,0.84);color:#f8fafc;font-size:9px;font-weight:600;white-space:nowrap;display:inline-flex;align-items:center;">${codeHtml}${typeTagHtml}</div>
          </div>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });
        const marker = L.marker([cust.lat, cust.lng], {
          icon,
          zIndexOffset: isTraced || isImpacted ? 350 : 50,
        }).addTo(group);
        marker.on('click', (ev: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(ev);
          onConfirmUnlinkCustomer(null);
          onSelectCable(null);
          onSelectPin({ kind: 'customer', item: cust });
        });
      }
    }

    // Network Node Markers (SERVER, OLT, ODC, ODP, MC, AP)
    if (showNodes) {
      for (const node of nodes) {
        if (!isNodeVisible(node.id)) continue;
        const fill = getNodeColor(node);
        const shortLabel = SHORT_LABELS[node.type] || 'ODP';
        const codeHtml = escapeHtml(node.code);
        const isTraced = Boolean(highlightedNodeIds && highlightedNodeIds.has(node.id));
        const isImpacted = Boolean(impactedNodeIds && impactedNodeIds.has(node.id));
        const dim = (highlightedNodeIds && !isTraced) || (impactedNodeIds && !isImpacted);
        const borderCol = isImpacted ? '#ef4444' : isTraced ? '#22d3ee' : '#ffffff';
        const icon = L.divIcon({
          className: 'iqomedia-map-pin',
          html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%);opacity:${dim ? 0.35 : 1};">
            <div style="padding:3px 7px;border-radius:6px;background:${fill};border:2.5px solid ${borderCol};color:#ffffff;font-size:10px;font-weight:800;letter-spacing:0.03em;box-shadow:0 2px 6px rgba(0,0,0,0.35);white-space:nowrap;">${shortLabel}</div>
            <div style="margin-top:2px;padding:0 5px;border-radius:4px;background:rgba(15,23,42,0.88);color:#ffffff;font-size:10px;font-weight:600;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,0.25);">${codeHtml}</div>
          </div>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });
        const marker = L.marker([node.lat, node.lng], {
          icon,
          zIndexOffset: isTraced || isImpacted ? 380 : 200,
        }).addTo(group);
        marker.on('click', (ev: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(ev);
          onConfirmDeleteNode(null);
          onSelectCable(null);
          onSelectPin({ kind: 'node', item: node });
        });
      }
    }

    // Distance & Optical Loss Ruler Overlay
    if (measurePoints.length > 0) {
      if (measurePoints.length >= 2) {
        L.polyline(
          measurePoints.map((p) => [p.lat, p.lng] as [number, number]),
          {
            color: '#10b981',
            weight: 3.5,
            dashArray: '6 5',
            interactive: false,
          }
        ).addTo(group);
      }
      let cumMeters = 0;
      measurePoints.forEach((pt, idx) => {
        if (idx > 0) {
          cumMeters += Math.round(haversineMeters(measurePoints[idx - 1], pt));
        }
        const mIcon = L.divIcon({
          className: 'iqomedia-measure-pt',
          html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%);">
            <div style="width:18px;height:18px;border-radius:9999px;background:#059669;border:2px solid #ffffff;color:#ffffff;font-size:9px;font-weight:800;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(0,0,0,0.4);">${idx + 1}</div>
            ${idx > 0 ? `<div style="margin-top:2px;padding:1px 4px;border-radius:3px;background:#064e3b;color:#ecfdf5;font-size:9px;font-weight:700;white-space:nowrap;">${cumMeters} m</div>` : ''}
          </div>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });
        L.marker([pt.lat, pt.lng], { icon: mIcon, zIndexOffset: 460, interactive: false }).addTo(group);
      });
    }

    // Focused Coordinate Target
    if (focusedTarget) {
      const icon = L.divIcon({
        className: 'iqomedia-map-pin',
        html: `<div style="display:flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:9999px;background:rgba(124,58,237,0.28);border:2px solid #7c3aed;transform:translate(-50%,-50%);">
          <div style="width:10px;height:10px;border-radius:9999px;background:#7c3aed;border:2px solid #ffffff;"></div>
        </div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      const marker = L.marker([focusedTarget.lat, focusedTarget.lng], {
        icon,
        zIndexOffset: 300,
      }).addTo(group);
      marker.on('click', (ev: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(ev);
        onSelectCable(null);
        onSelectPin({ kind: 'target', item: focusedTarget });
      });
    }
  }, [
    nodes,
    customers,
    salesLeads,
    nodeLookup,
    nodeOpticsMap,
    customerOpticsMap,
    showNodes,
    showCustomers,
    showLeads,
    showFibers,
    showRadius,
    visibleNodeIds,
    visibleCustomerIds,
    highlightedNodeIds,
    highlightedCustomerId,
    impactedNodeIds,
    impactedCustomerIds,
    measurePoints,
    focusedTarget,
    editingCable?.kind,
    editingCable?.targetId,
    onSelectPin,
    onSelectCable,
    onConfirmDeleteNode,
    onConfirmUnlinkCustomer,
  ]);

  // 6. Render Active Interactive Cable Route Editor (with Draggable Waypoints)
  useEffect(() => {
    const group = editGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (!editingCable) return;

    const currentWps = editingCable.waypoints.map((p) => ({ ...p }));
    const buildLatLngs = (): [number, number][] => [
      [editingCable.start.lat, editingCable.start.lng],
      ...currentWps.map((p) => [p.lat, p.lng] as [number, number]),
      [editingCable.end.lat, editingCable.end.lng],
    ];

    const polyline = L.polyline(buildLatLngs(), {
      color: '#f59e0b',
      weight: 4.5,
      opacity: 0.95,
    }).addTo(group);

    // Endpoint anchors
    for (const pt of [editingCable.start, editingCable.end]) {
      L.circleMarker([pt.lat, pt.lng], {
        radius: 6,
        color: '#ffffff',
        weight: 2,
        fillColor: '#d97706',
        fillOpacity: 1,
        interactive: false,
      }).addTo(group);
    }

    // Draggable waypoint & Joint Closure (JC) handles
    currentWps.forEach((wp, idx) => {
      const isClosure = Boolean(wp.isClosure);
      const jcTitle = wp.closureCode?.trim() || `JC-${idx + 1}`;
      const icon = isClosure
        ? L.divIcon({
            className: 'iqomedia-jc-handle',
            html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%);cursor:grab;">
              <div style="padding:2px 7px;border-radius:5px;background:#4338ca;border:2px solid #ffffff;color:#ffffff;font-size:10px;font-weight:800;box-shadow:0 2px 6px rgba(0,0,0,0.45);white-space:nowrap;">JC · ${escapeHtml(jcTitle)}</div>
            </div>`,
            iconSize: [0, 0],
            iconAnchor: [0, 0],
          })
        : L.divIcon({
            className: 'iqomedia-wp-handle',
            html: `<div style="width:22px;height:22px;border-radius:9999px;background:#f59e0b;border:2px solid #ffffff;color:#0f172a;font-size:10px;font-weight:800;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 5px rgba(0,0,0,0.4);cursor:grab;">${idx + 1}</div>`,
            iconSize: [22, 22],
            iconAnchor: [11, 11],
          });
      const wpMarker = L.marker([wp.lat, wp.lng], {
        icon,
        draggable: true,
        zIndexOffset: isClosure ? 440 : 400,
      }).addTo(group);

      wpMarker.on('drag', (ev: L.LeafletEvent) => {
        const ll = (ev.target as L.Marker).getLatLng();
        currentWps[idx] = {
          ...currentWps[idx],
          lat: Number(ll.lat.toFixed(6)),
          lng: Number(ll.lng.toFixed(6)),
        };
        polyline.setLatLngs(buildLatLngs());
      });

      wpMarker.on('dragend', () => {
        syncWaypointsRef.current(currentWps.map((p) => ({ ...p })));
      });
    });
  }, [
    editingCable?.kind,
    editingCable?.targetId,
    editingCable?.syncSeq,
    editingCable?.start.lat,
    editingCable?.start.lng,
    editingCable?.end.lat,
    editingCable?.end.lng,
    editingCable?.waypoints.length,
  ]);

  return (
    <div className="relative isolate overflow-hidden w-full h-full">
      <div ref={containerRef} className="w-full h-full z-0" />

      {/* Base Map Style Switcher (100% Keyless: OSM / Esri Satellite / Carto Light) */}
      <div className="absolute top-3 left-14 z-[450] inline-flex items-center gap-1 p-1 bg-white/95 backdrop-blur border border-slate-200 rounded-lg shadow-sm text-[11px] font-medium">
        <button
          type="button"
          onClick={() => setTileStyle('osm')}
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded transition-colors ${
            tileStyle === 'osm'
              ? 'bg-sky-600 text-white'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <MapIcon className="w-3.5 h-3.5" />
          Peta Jalan
        </button>
        <button
          type="button"
          onClick={() => setTileStyle('satellite')}
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded transition-colors ${
            tileStyle === 'satellite'
              ? 'bg-sky-600 text-white'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Satellite className="w-3.5 h-3.5" />
          Satelit
        </button>
        <button
          type="button"
          onClick={() => setTileStyle('clean')}
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded transition-colors ${
            tileStyle === 'clean'
              ? 'bg-sky-600 text-white'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          Bersih
        </button>
      </div>

      {/* Floating Info Card for Selected Pin or Cable */}
      {(selectedPin || selectedCable) && (
        <div className="absolute top-3 right-3 w-72 max-w-[calc(100%-24px)] bg-white border border-slate-200 rounded-xl shadow-lg p-3.5 text-xs space-y-2 z-[500]">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <span className="font-semibold text-slate-900 truncate">
              {selectedCable
                ? `Segmen Kabel · ${selectedCable.label}`
                : selectedPin?.kind === 'node'
                ? `${selectedPin.item.code} (${selectedPin.item.type})`
                : selectedPin?.kind === 'customer'
                ? `${selectedPin.item.customerCode} · ${selectedPin.item.fullName}`
                : selectedPin?.kind === 'lead'
                ? `Prospek · ${selectedPin.item.prospectName}`
                : selectedPin?.kind === 'closure'
                ? `Joint Closure · ${selectedPin.item.code}`
                : selectedPin?.kind === 'target'
                ? selectedPin.item.label
                : ''}
            </span>
            <button
              type="button"
              onClick={() => {
                onSelectPin(null);
                onSelectCable(null);
              }}
              className="text-slate-400 hover:text-slate-700"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {selectedCable && (
            <div className="space-y-2 text-slate-700">
              <div>
                Panjang Jalur: <strong>{selectedCable.lengthMeters} m</strong> (
                {selectedCable.waypointCount} titik belok
                {selectedCable.closureCount ? ` · ${selectedCable.closureCount} Joint Closure` : ''})
              </div>
              <div className="text-[11px] text-slate-500">{selectedCable.rxNote}</div>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    if (selectedCable.kind === 'node') {
                      const n = nodeLookup[selectedCable.nodeId];
                      if (n) onStartEditNodeCable(n);
                    } else {
                      const c = customers.find((x) => x.id === selectedCable.customerId);
                      if (c) onStartEditCustomerCable(c);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-600 text-white rounded text-[11px] font-medium hover:bg-amber-700"
                >
                  <Route className="w-3 h-3" />
                  Edit Jalur Kabel
                </button>
              )}
            </div>
          )}

          {selectedPin?.kind === 'node' && (() => {
            const node = nodeLookup[selectedPin.item.id] || selectedPin.item;
            const parent = node.parentNodeId ? nodeLookup[node.parentNodeId] : undefined;
            const linkedRouter =
              node.type === 'SERVER' && node.mikrotikRouterId
                ? routerLookup[node.mikrotikRouterId]
                : undefined;
            const optics = nodeOpticsMap[node.id];
            const grade = optics ? getOpticalSignalGrade(optics.dropPortDbm) : null;
            const cableMeta = parseCableMeta(node.cableWaypoints);
            return (
              <div className="space-y-1.5 text-slate-700">
                <div className="font-semibold text-slate-900">{node.name}</div>
                {linkedRouter && (
                  <div className="text-[11px] text-violet-800 bg-violet-50 border border-violet-200 rounded px-2 py-1">
                    MikroTik: {linkedRouter.identity || linkedRouter.name} ({linkedRouter.host})
                  </div>
                )}
                <div>
                  Uplink: {parent ? parent.code : 'Root'}
                  {node.uplinkPortLabel ? (
                    <span className="ml-1.5 font-mono font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded px-1">
                      {node.uplinkPortLabel}
                    </span>
                  ) : null}
                </div>
                {parent && (cableMeta.cableCode || cableMeta.cores || cableMeta.tubeColor) && (
                  <div className="text-[11px] bg-slate-50 border border-slate-200 rounded px-2 py-1 flex flex-wrap items-center gap-1.5">
                    {cableMeta.tubeColor && (
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-slate-300 inline-block"
                        style={{ backgroundColor: getCoreColorHex(cableMeta.tubeColor) }}
                      />
                    )}
                    <span className="font-mono">
                      {cableMeta.role ? CABLE_ROLE_LABELS[cableMeta.role].split(' ')[0] : 'Kabel'}
                      {cableMeta.cableCode ? ` ${cableMeta.cableCode}` : ''} · {cableMeta.cores || 'FO'}
                      {cableMeta.tubeColor ? ` (${cableMeta.tubeColor})` : ''}
                    </span>
                  </div>
                )}
                {node.type === 'MC' && (cableMeta.mcModel || cableMeta.mcWavelength) && (
                  <div className="text-[11px] bg-orange-50 border border-orange-200 text-orange-950 rounded px-2 py-1 space-y-0.5">
                    <div className="font-semibold">{cableMeta.mcModel || 'Media Converter'}</div>
                    <div className="font-mono text-[10px]">
                      {cableMeta.mcWavelength || 'BiDi'} · TX {typeof cableMeta.mcTxDbm === 'number' ? cableMeta.mcTxDbm : -3} dBm
                      {cableMeta.mcPowerSource ? ` · ${cableMeta.mcPowerSource}` : ''}
                    </div>
                  </div>
                )}
                {node.type !== 'SERVER' && node.type !== 'OLT' && optics?.oltSourceCode && (
                  <div className="text-[11px] text-indigo-800 bg-indigo-50/70 border border-indigo-200 rounded px-2 py-1 font-mono">
                    Sumber OLT: <strong>{optics.oltSourceCode}</strong>
                    {optics.oltSourcePort ? ` · ${optics.oltSourcePort}` : ''}
                  </div>
                )}
                {optics && grade && node.type !== 'SERVER' && (
                  <div className="text-[11px] bg-slate-50 border border-slate-200 rounded p-1.5 space-y-1">
                    <div>
                      Splitter: <strong>{optics.splitterSummary}</strong>
                    </div>
                    <div>
                      Drop: <strong>{optics.dropPortDbm} dBm</strong> ({grade.label})
                    </div>
                    {node.splitterMode === 'dual_ratio' &&
                      optics.branch1Dbm !== null &&
                      optics.branch2Dbm !== null && (
                        <div className="flex flex-wrap gap-1 pt-0.5 font-mono text-[10px]">
                          <span className="px-1.5 py-0.5 bg-violet-50 text-violet-800 border border-violet-200 rounded">
                            {optics.branch1Label}: {optics.branch1Dbm} dBm
                          </span>
                          <span className="px-1.5 py-0.5 bg-sky-50 text-sky-800 border border-sky-200 rounded">
                            {optics.branch2Label}: {optics.branch2Dbm} dBm
                          </span>
                        </div>
                      )}
                  </div>
                )}
                <div className="text-[11px] text-slate-500">
                  Port {node.usedPorts}/{node.capacityPorts} ·{' '}
                  {childNodeCountByParent[node.id] || 0} sub-node ·{' '}
                  {customerCountByNode[node.id] || 0} pelanggan
                </div>

                {/* Trace & Outage Impact quick actions */}
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {onTraceTarget && (
                    <button
                      type="button"
                      onClick={() => onTraceTarget({ kind: 'node', nodeId: node.id })}
                      className="inline-flex items-center gap-1 px-2 py-1 bg-cyan-50 text-cyan-800 border border-cyan-200 rounded text-[11px] font-medium hover:bg-cyan-100"
                    >
                      <GitBranch className="w-3 h-3" />
                      Lacak Rantai
                    </button>
                  )}
                  {onSimulateOutage && (
                    <button
                      type="button"
                      onClick={() => onSimulateOutage(node.id)}
                      className="inline-flex items-center gap-1 px-2 py-1 bg-rose-50 text-rose-700 border border-rose-200 rounded text-[11px] font-medium hover:bg-rose-100"
                    >
                      <ZapOff className="w-3 h-3" />
                      Cek Dampak
                    </button>
                  )}
                </div>

                {/* Contextual Spawn Downstream Node / Attach Customer */}
                {isAdmin && onSpawnChildNode && (
                  <div className="pt-1 flex flex-wrap gap-1 border-t border-slate-100">
                    {node.type === 'SERVER' && (
                      <>
                        <button
                          type="button"
                          onClick={() => onSpawnChildNode(node, 'OLT')}
                          className="inline-flex items-center gap-1 px-2 py-1 bg-slate-900 text-white rounded text-[10px] font-medium"
                        >
                          <Plus className="w-3 h-3" />
                          + OLT
                        </button>
                        <button
                          type="button"
                          onClick={() => onSpawnChildNode(node, 'MC')}
                          className="inline-flex items-center gap-1 px-2 py-1 bg-orange-600 text-white rounded text-[10px] font-medium"
                        >
                          <Plus className="w-3 h-3" />
                          + Media Converter
                        </button>
                      </>
                    )}
                    {node.type === 'OLT' && (
                      <>
                        <button
                          type="button"
                          onClick={() => onSpawnChildNode(node, 'ODC')}
                          className="inline-flex items-center gap-1 px-2 py-1 bg-sky-700 text-white rounded text-[10px] font-medium"
                        >
                          <Plus className="w-3 h-3" />
                          + Backbone ODC
                        </button>
                        <button
                          type="button"
                          onClick={() => onSpawnChildNode(node, 'ODP')}
                          className="inline-flex items-center gap-1 px-2 py-1 bg-sky-600 text-white rounded text-[10px] font-medium"
                        >
                          <Plus className="w-3 h-3" />
                          + ODP PON
                        </button>
                        <button
                          type="button"
                          onClick={() => onSpawnChildNode(node, 'MC')}
                          className="inline-flex items-center gap-1 px-2 py-1 bg-orange-600 text-white rounded text-[10px] font-medium"
                        >
                          <Plus className="w-3 h-3" />
                          + MC
                        </button>
                      </>
                    )}
                    {(node.type === 'ODC' || node.type === 'ODP' || node.type === 'MC') && (
                      <>
                        <button
                          type="button"
                          onClick={() => onSpawnChildNode(node, 'ODP')}
                          className="inline-flex items-center gap-1 px-2 py-1 bg-sky-600 text-white rounded text-[10px] font-medium"
                        >
                          <Plus className="w-3 h-3" />
                          + Estafet ODP
                        </button>
                        <button
                          type="button"
                          onClick={() => onSpawnChildNode(node, 'MC')}
                          className="inline-flex items-center gap-1 px-2 py-1 bg-orange-600 text-white rounded text-[10px] font-medium"
                        >
                          <Plus className="w-3 h-3" />
                          + Estafet MC
                        </button>
                        {onQuickAttachCustomer && (
                          <button
                            type="button"
                            onClick={() => onQuickAttachCustomer(node)}
                            className="inline-flex items-center gap-1 px-2 py-1 bg-emerald-600 text-white rounded text-[10px] font-medium"
                          >
                            <UserPlus className="w-3 h-3" />
                            + Pelanggan
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}

                {isAdmin && (
                  <div className="pt-1 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenEditNode(node)}
                      className="inline-flex items-center gap-1 px-2 py-1 bg-slate-900 text-white rounded text-[11px]"
                    >
                      <Pencil className="w-3 h-3" />
                      Edit
                    </button>
                    {parent && (
                      <button
                        type="button"
                        onClick={() => onStartEditNodeCable(node)}
                        className="inline-flex items-center gap-1 px-2 py-1 bg-amber-600 text-white rounded text-[11px]"
                      >
                        <Route className="w-3 h-3" />
                        Kabel
                      </button>
                    )}
                    {confirmDeleteNodeId === node.id ? (
                      <button
                        type="button"
                        disabled={deletingNodeId === node.id}
                        onClick={() => onDeleteNode(node)}
                        className="inline-flex items-center gap-1 px-2 py-1 bg-red-600 text-white rounded text-[11px]"
                      >
                        <Check className="w-3 h-3" />
                        Ya, Hapus
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onConfirmDeleteNode(node.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 bg-red-50 text-red-700 border border-red-200 rounded text-[11px]"
                      >
                        <Trash2 className="w-3 h-3" />
                        Hapus
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {selectedPin?.kind === 'customer' && (() => {
            const cust =
              customers.find((c) => c.id === selectedPin.item.id) || selectedPin.item;
            const linkedOdp = cust.odpId ? nodeLookup[cust.odpId] : undefined;
            const cOpt = customerOpticsMap[cust.id];
            const isHotspotBulanan = cust.serviceType === 'hotspot_rumahan';
            return (
              <div className="space-y-1.5 text-slate-700">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border ${
                      isHotspotBulanan
                        ? 'bg-sky-50 text-sky-800 border-sky-200'
                        : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                    }`}
                  >
                    {isHotspotBulanan ? 'Hotspot Bulanan' : 'PPPoE'}
                  </span>
                  <span className="font-mono text-[11px] text-slate-600">
                    {isHotspotBulanan
                      ? `User HS: ${cust.hotspotUsername || cust.pppoeUser}`
                      : `PPPoE: ${cust.pppoeUser}`}
                  </span>
                </div>
                <div>{cust.address}</div>
                <div>
                  ODP: {linkedOdp ? linkedOdp.code : 'Belum Terhubung'}
                  {cust.odpPortNumber ? ` · Port #${cust.odpPortNumber}` : ''}
                </div>
                {cOpt?.linked && cOpt.oltSourceCode && (
                  <div className="text-[11px] text-indigo-800 bg-indigo-50/70 border border-indigo-200 rounded px-2 py-1 font-mono">
                    OLT: <strong>{cOpt.oltSourceCode}</strong>
                    {cOpt.oltSourcePort ? ` · ${cOpt.oltSourcePort}` : ''}
                  </div>
                )}
                {cOpt?.linked && (
                  <div className="text-[11px] bg-slate-50 border border-slate-200 rounded p-1.5">
                    Est. Rx ONT: <strong>{cOpt.estimatedRxDbm} dBm</strong> · Drop{' '}
                    {cOpt.dropLengthMeters} m
                  </div>
                )}
                <div>
                  Paket: {cust.packageName} · {formatRupiah(cust.monthlyFee)}
                </div>
                {onTraceTarget && cust.odpId && (
                  <button
                    type="button"
                    onClick={() => onTraceTarget({ kind: 'customer', customer: cust })}
                    className="inline-flex items-center gap-1 px-2 py-1 bg-cyan-50 text-cyan-800 border border-cyan-200 rounded text-[11px] font-medium hover:bg-cyan-100"
                  >
                    <GitBranch className="w-3 h-3" />
                    Lacak Jalur MikroTik → ONT
                  </button>
                )}
                {isAdmin && (
                  <div className="pt-1 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenEditCustomer(cust)}
                      className="inline-flex items-center gap-1 px-2 py-1 bg-sky-600 text-white rounded text-[11px]"
                    >
                      <Link2 className="w-3 h-3" />
                      Atur ODP
                    </button>
                    {linkedOdp && (
                      <button
                        type="button"
                        onClick={() => onStartEditCustomerCable(cust)}
                        className="inline-flex items-center gap-1 px-2 py-1 bg-amber-600 text-white rounded text-[11px]"
                      >
                        <Route className="w-3 h-3" />
                        Kabel Drop
                      </button>
                    )}
                    {cust.odpId &&
                      (confirmUnlinkCustomerId === cust.id ? (
                        <button
                          type="button"
                          onClick={() => onUnlinkCustomer(cust.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 bg-red-600 text-white rounded text-[11px]"
                        >
                          <Check className="w-3 h-3" />
                          Putus
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onConfirmUnlinkCustomer(cust.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 bg-amber-50 text-amber-800 border border-amber-200 rounded text-[11px]"
                        >
                          <Unlink className="w-3 h-3" />
                          Putus Link
                        </button>
                      ))}
                  </div>
                )}
              </div>
            );
          })()}

          {selectedPin?.kind === 'lead' && (
            <div className="space-y-1 text-slate-700">
              <div>Paket: {selectedPin.item.packageName}</div>
              <div>Sales: {selectedPin.item.salesRepName}</div>
              <div>Status: {selectedPin.item.stage}</div>
            </div>
          )}

          {selectedPin?.kind === 'closure' && (
            <div className="space-y-1.5 text-slate-700">
              <div>
                Segmen Backbone: <strong className="font-mono">{selectedPin.item.segmentLabel}</strong>
              </div>
              <div>
                Kapasitas Core: <strong className="font-mono">{selectedPin.item.cores}</strong>
              </div>
              {isAdmin && nodeLookup[selectedPin.item.nodeId] && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      const n = nodeLookup[selectedPin.item.nodeId];
                      if (n) onStartEditNodeCable(n);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-600 text-white rounded text-[11px] font-medium hover:bg-indigo-700"
                  >
                    <Route className="w-3 h-3" />
                    Edit Jalur &amp; Joint Closure
                  </button>
                </div>
              )}
            </div>
          )}

          {selectedPin?.kind === 'target' && (
            <div className="space-y-2 text-slate-700">
              <div className="font-mono text-[11px]">
                {selectedPin.item.lat.toFixed(6)}, {selectedPin.item.lng.toFixed(6)}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {isAdmin && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenCreateNode('ODP', {
                          lat: selectedPin.item.lat,
                          lng: selectedPin.item.lng,
                        })
                      }
                      className="px-2 py-1 bg-sky-600 text-white rounded text-[11px]"
                    >
                      Tambah ODP di Sini
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenCreateNode('MC', {
                          lat: selectedPin.item.lat,
                          lng: selectedPin.item.lng,
                        })
                      }
                      className="px-2 py-1 bg-orange-600 text-white rounded text-[11px]"
                    >
                      Tambah Media Converter
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onClearFocusedTarget();
                    onSelectPin(null);
                  }}
                  className="px-2 py-1 bg-slate-100 text-slate-700 rounded text-[11px]"
                >
                  Hapus Penanda
                </button>
              </div>
            </div>
          )}

          {selectedPin && selectedPin.kind !== 'target' && (
            <div className="pt-1 border-t border-slate-100 flex items-center justify-between">
              <span className="font-mono text-[10px] text-slate-500">
                {selectedPin.item.lat.toFixed(5)}, {selectedPin.item.lng.toFixed(5)}
              </span>
              <button
                type="button"
                onClick={() => onTriggerFocus(selectedPin.item.lat, selectedPin.item.lng, 19)}
                className="inline-flex items-center gap-1 px-2 py-0.5 bg-sky-50 text-sky-700 border border-sky-200 rounded text-[11px]"
              >
                <Crosshair className="w-3 h-3" />
                Fokus
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
