import React, { useMemo, useState } from 'react';
import {
  Activity,
  Cable,
  Check,
  Cpu,
  Crosshair,
  Filter,
  GitBranch,
  Layers,
  Link2,
  LocateFixed,
  MapPin,
  Maximize2,
  Pencil,
  Plus,
  RotateCcw,
  Route,
  Router,
  Ruler,
  Save,
  Server,
  ShieldAlert,
  Trash2,
  Undo2,
  Unlink,
  UserPlus,
  Users,
  Wand2,
  X,
  ZapOff,
} from 'lucide-react';
import type {
  AcsDevice,
  ActiveModule,
  Customer,
  MikrotikRouter,
  NetworkNode,
  NodeStatus,
  NodeType,
  PortBranchType,
  PppoeAccount,
  SalesLead,
  SplitterMode,
} from '../types';
import {
  createNetworkNode,
  deleteNetworkNode,
  updateCustomerTopologyLink,
  updateNetworkNode,
  updateNodeCableWaypoints,
} from '../services/firestoreService';
import {
  buildFullChainTrace,
  CABLE_CORE_OPTIONS,
  CABLE_ROLE_LABELS,
  calculateCustomerOpticalBudget,
  calculateNodeOpticalBudget,
  calculatePathLengthMeters,
  computeOutageImpact,
  countJointClosures,
  formatBranchBadge,
  formatSplitterSummary,
  getCoreColorHex,
  getOdpPortAvailability,
  getOltPonTxDbm,
  getOpticalSignalGrade,
  haversineMeters,
  MC_MODEL_OPTIONS,
  MC_WAVELENGTH_OPTIONS,
  normalizePonLabel,
  parseCableMeta,
  parseCableWaypoints,
  parseOltPonPowers,
  pickFirstAvailableOdpPort,
  PLC_SPLITTERS,
  RATIO_SPLITTERS,
  serializeCableData,
  serializeOltPonPowers,
  TIA598_CORE_COLORS,
  type CableInstallType,
  type CableRole,
  type CableSegmentMeta,
  type FullChainTraceResult,
  type LatLngPoint,
  type OutageImpactSummary,
  type TopologyAuditIssue,
} from '../utils/fiberOptics';
import { LeafletTopologyMap } from './LeafletTopologyMap';
import { SchematicTopologyMap } from './SchematicTopologyMap';
import { OdpPortSelector } from './OdpPortSelector';
import { CascadingOdpSelector } from './CascadingOdpSelector';
import { TopologyChainWizardModal, type WizardChainCompletedPayload } from './TopologyChainWizardModal';
import { MapBomAuditPanel } from './MapBomAuditPanel';

interface NetworkMapViewProps {
  uid: string;
  isAdmin: boolean;
  nodes: NetworkNode[];
  customers: Customer[];
  salesLeads: SalesLead[];
  mikrotikRouters: MikrotikRouter[];
  pppoeAccounts?: PppoeAccount[];
  devices?: AcsDevice[];
  onNavigate?: (mod: ActiveModule) => void;
}

type SelectedPin =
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

type SelectedCable =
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

type EditingCableState =
  | {
      kind: 'node';
      targetId: string;
      label: string;
      start: LatLngPoint;
      end: LatLngPoint;
      waypoints: LatLngPoint[];
      meta: CableSegmentMeta;
      syncSeq: number;
      toolMode: 'waypoint' | 'jc';
      nextClosureCode: string;
      nextClosureCores: string;
    }
  | {
      kind: 'customer';
      targetId: string;
      label: string;
      start: LatLngPoint;
      end: LatLngPoint;
      waypoints: LatLngPoint[];
      meta: CableSegmentMeta;
      syncSeq: number;
      toolMode: 'waypoint' | 'jc';
      nextClosureCode: string;
      nextClosureCores: string;
    }
  | null;

type TopologyTab = 'nodes' | 'customers' | 'tree' | 'bom' | 'audit';

const DEFAULT_CENTER = { lat: -6.2312, lng: 106.8535 };

const NODE_TYPE_LABELS: Record<NodeType, string> = {
  SERVER: 'Server / Router MikroTik',
  OLT: 'OLT (Optical Line Terminal)',
  ODC: 'ODC (Kabinet Distribusi)',
  ODP: 'ODP (Tiang Distribusi)',
  MC: 'Media Converter (HTB / FO)',
  AP: 'AP (Wireless Sector)',
};

const NODE_DEFAULT_RADIUS: Record<NodeType, number> = {
  SERVER: 650,
  OLT: 450,
  ODC: 220,
  ODP: 120,
  MC: 90,
  AP: 160,
};

const NODE_DEFAULT_CAPACITY: Record<NodeType, number> = {
  SERVER: 16,
  OLT: 16,
  ODC: 24,
  ODP: 8,
  MC: 4,
  AP: 32,
};

const UPLINK_HINTS: Record<NodeType, string> = {
  SERVER: 'Biasanya menjadi Root teratas (uplink ISP / NOC) tanpa parent.',
  OLT: 'Disarankan terhubung ke node SERVER / Router MikroTik.',
  ODC: 'Disarankan terhubung ke node OLT (atau langsung ke SERVER).',
  ODP: 'Disarankan terhubung ke kabinet ODC, ODP sebelumnya (estafet), atau langsung ke OLT.',
  MC: 'Dapat terhubung ke ODP, ODC, OLT, Server MikroTik, atau Media Converter (estafet) lain.',
  AP: 'Disarankan terhubung ke ODC, OLT, atau SERVER.',
};

function parseCoordinatePair(raw: string): { lat: number; lng: number } | null {
  const cleaned = raw.trim().replace(/[()]/g, '');
  const parts = cleaned.split(/[\s,;]+/).filter(Boolean);
  if (parts.length !== 2) return null;
  const lat = Number(parts[0]);
  const lng = Number(parts[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

function getNodeBadgeClass(type: NodeType): string {
  switch (type) {
    case 'SERVER':
      return 'bg-violet-50 text-violet-800 border-violet-200';
    case 'OLT':
      return 'bg-slate-900 text-white border-slate-900';
    case 'ODC':
      return 'bg-sky-100 text-sky-900 border-sky-200';
    case 'MC':
      return 'bg-orange-50 text-orange-800 border-orange-200';
    case 'AP':
      return 'bg-teal-50 text-teal-800 border-teal-200';
    case 'ODP':
    default:
      return 'bg-sky-50 text-sky-700 border-sky-200';
  }
}

function buildChainLabels(
  startNodeId: string,
  nodeLookup: Record<string, NetworkNode>
): NetworkNode[] {
  const chain: NetworkNode[] = [];
  const visited: Record<string, boolean> = {};
  let cursor: NetworkNode | undefined = nodeLookup[startNodeId];
  while (cursor && !visited[cursor.id]) {
    visited[cursor.id] = true;
    chain.unshift(cursor);
    cursor = cursor.parentNodeId ? nodeLookup[cursor.parentNodeId] : undefined;
  }
  return chain;
}

function getDescendantNodeIds(
  rootId: string,
  nodes: NetworkNode[]
): Record<string, boolean> {
  const result: Record<string, boolean> = { [rootId]: true };
  const queue: string[] = [rootId];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    for (const n of nodes) {
      if (n.parentNodeId === current && !result[n.id]) {
        result[n.id] = true;
        queue.push(n.id);
      }
    }
  }
  return result;
}

export const NetworkMapView: React.FC<NetworkMapViewProps> = ({
  uid,
  isAdmin,
  nodes,
  customers,
  salesLeads,
  mikrotikRouters,
  pppoeAccounts = [],
  devices = [],
  onNavigate,
}) => {
  const [mapViewMode, setMapViewMode] = useState<'leaflet' | 'schematic'>('leaflet');

  const pppoeByCustomer = useMemo(() => {
    const map: Record<string, PppoeAccount> = {};
    pppoeAccounts.forEach((p) => {
      if (p.customerId) map[p.customerId] = p;
      if (p.username) map[`u:${p.username.toLowerCase()}`] = p;
    });
    return map;
  }, [pppoeAccounts]);

  const deviceByCustomer = useMemo(() => {
    const map: Record<string, AcsDevice> = {};
    devices.forEach((d) => {
      if (d.customerId) map[d.customerId] = d;
      if (d.pppoeUser) map[`u:${d.pppoeUser.toLowerCase()}`] = d;
    });
    return map;
  }, [devices]);

  const [showNodes, setShowNodes] = useState(true);
  const [showCustomers, setShowCustomers] = useState(true);
  const [showLeads, setShowLeads] = useState(true);
  const [showFibers, setShowFibers] = useState(true);
  const [showRadius, setShowRadius] = useState(true);
  const [selectedPin, setSelectedPin] = useState<SelectedPin>(null);
  const [selectedCable, setSelectedCable] = useState<SelectedCable>(null);

  // Interactive Cable Route Editor state
  const [editingCable, setEditingCable] = useState<EditingCableState>(null);
  const [savingCable, setSavingCable] = useState(false);

  // Add / Edit Node Modal state
  const [addingMode, setAddingMode] = useState(false);
  const [pendingMapPickType, setPendingMapPickType] = useState<NodeType>('ODP');
  const [showNodeModal, setShowNodeModal] = useState(false);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [nodeCode, setNodeCode] = useState('');
  const [nodeName, setNodeName] = useState('');
  const [nodeType, setNodeType] = useState<NodeType>('ODP');
  const [nodeRouterId, setNodeRouterId] = useState('');
  const [nodeArea, setNodeArea] = useState('RW 05');
  const [nodeCapacity, setNodeCapacity] = useState(8);
  const [nodeUsedPorts, setNodeUsedPorts] = useState(0);
  const [nodeRadius, setNodeRadius] = useState(120);
  const [nodeStatus, setNodeStatus] = useState<NodeStatus>('online');
  const [nodeLat, setNodeLat] = useState(DEFAULT_CENTER.lat);
  const [nodeLng, setNodeLng] = useState(DEFAULT_CENTER.lng);
  const [nodeParent, setNodeParent] = useState('');
  const [nodeUplinkPort, setNodeUplinkPort] = useState('');
  const [uplinkFilterOltId, setUplinkFilterOltId] = useState<string>('__ALL__');
  const [uplinkFilterPon, setUplinkFilterPon] = useState<string>('__ALL_PON__');
  const [nodeSplitterMode, setNodeSplitterMode] = useState<SplitterMode>('none');
  const [nodeSplitterSpec, setNodeSplitterSpec] = useState('1:8');
  const [nodeSecondaryRatio, setNodeSecondaryRatio] = useState('20:80');
  const [nodeSecondaryPlc, setNodeSecondaryPlc] = useState('none');
  const [nodeBranch1Label, setNodeBranch1Label] = useState('');
  const [nodeBranch2Label, setNodeBranch2Label] = useState('');
  const [nodeParentBranch, setNodeParentBranch] = useState<PortBranchType>('auto');
  const [nodeOltTxDbm, setNodeOltTxDbm] = useState(7.0);
  const [nodeOltPonPowers, setNodeOltPonPowers] = useState<Record<string, number>>({});
  const [nodeSpliceCount, setNodeSpliceCount] = useState(2);
  const [nodeCableWaypoints, setNodeCableWaypoints] = useState('');
  const [nodeCableMeta, setNodeCableMeta] = useState<CableSegmentMeta>({});
  const [nodeModalError, setNodeModalError] = useState('');
  const [savingNode, setSavingNode] = useState(false);

  // Full Chain Wizard, Quick Attach Customer, Filter, Ruler, Trace & Outage Simulator
  const [showChainWizard, setShowChainWizard] = useState(false);
  const [quickAttachTargetNode, setQuickAttachTargetNode] = useState<NetworkNode | null>(null);
  const [quickAttachCustId, setQuickAttachCustId] = useState('');
  const [quickAttachPort, setQuickAttachPort] = useState<number | undefined>(undefined);
  const [quickAttachDropCode, setQuickAttachDropCode] = useState('DC-01');
  const [quickAttachDropSlack, setQuickAttachDropSlack] = useState(10);
  const [savingQuickAttach, setSavingQuickAttach] = useState(false);

  const [mapFilterOltId, setMapFilterOltId] = useState<string>('__ALL__');
  const [mapFilterPon, setMapFilterPon] = useState<string>('__ALL_PON__');
  const [mapOnlyBackbone, setMapOnlyBackbone] = useState(false);

  const [measureMode, setMeasureMode] = useState(false);
  const [measurePoints, setMeasurePoints] = useState<LatLngPoint[]>([]);

  const [activeTrace, setActiveTrace] = useState<FullChainTraceResult | null>(null);
  const [activeOutageSim, setActiveOutageSim] = useState<OutageImpactSummary | null>(null);

  // Inline delete/unlink confirmations
  const [confirmDeleteNodeId, setConfirmDeleteNodeId] = useState<string | null>(null);
  const [deletingNodeId, setDeletingNodeId] = useState<string | null>(null);
  const [confirmUnlinkNodeId, setConfirmUnlinkNodeId] = useState<string | null>(null);
  const [confirmUnlinkCustomerId, setConfirmUnlinkCustomerId] = useState<string | null>(null);

  // Edit Customer Topology Modal state
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [custOdpId, setCustOdpId] = useState('');
  const [custOdpPortNumber, setCustOdpPortNumber] = useState<number | undefined>(undefined);
  const [custBranch, setCustBranch] = useState<PortBranchType>('tap');
  const [custLat, setCustLat] = useState(DEFAULT_CENTER.lat);
  const [custLng, setCustLng] = useState(DEFAULT_CENTER.lng);
  const [savingCustomerLink, setSavingCustomerLink] = useState(false);
  const [customerLinkError, setCustomerLinkError] = useState('');

  // Topology Settings Panel state
  const [topologyTab, setTopologyTab] = useState<TopologyTab>('nodes');
  const [nodeTypeFilter, setNodeTypeFilter] = useState<'ALL' | NodeType>('ALL');
  const [customerSearch, setCustomerSearch] = useState('');
  const [onlyUnlinkedCustomers, setOnlyUnlinkedCustomers] = useState(false);

  // Coordinate focus state
  const [latInput, setLatInput] = useState(String(DEFAULT_CENTER.lat));
  const [lngInput, setLngInput] = useState(String(DEFAULT_CENTER.lng));
  const [focusZoomInput, setFocusZoomInput] = useState(18);
  const [coordError, setCoordError] = useState('');
  const [locatingGps, setLocatingGps] = useState(false);
  const [quickJumpValue, setQuickJumpValue] = useState('');
  const [focusedTarget, setFocusedTarget] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const [focusCamera, setFocusCamera] = useState<{ seq: number; lat: number; lng: number; zoom: number }>({
    seq: 0,
    lat: DEFAULT_CENTER.lat,
    lng: DEFAULT_CENTER.lng,
    zoom: 16,
  });
  const [fitAllSeq, setFitAllSeq] = useState(0);

  // Lookups (plain Record objects to avoid shadowing built-in Map)
  const nodeLookup = useMemo(() => {
    const rec: Record<string, NetworkNode> = {};
    for (const n of nodes) rec[n.id] = n;
    return rec;
  }, [nodes]);

  const routerLookup = useMemo(() => {
    const rec: Record<string, MikrotikRouter> = {};
    for (const r of mikrotikRouters) rec[r.id] = r;
    return rec;
  }, [mikrotikRouters]);

  const mappedRouterIds = useMemo(() => {
    const rec: Record<string, string> = {};
    for (const n of nodes) {
      if (n.type === 'SERVER' && n.mikrotikRouterId) {
        rec[n.mikrotikRouterId] = n.id;
      }
    }
    return rec;
  }, [nodes]);

  const childNodeCountByParent = useMemo(() => {
    const rec: Record<string, number> = {};
    for (const n of nodes) {
      if (n.parentNodeId) {
        rec[n.parentNodeId] = (rec[n.parentNodeId] || 0) + 1;
      }
    }
    return rec;
  }, [nodes]);

  const customerCountByNode = useMemo(() => {
    const rec: Record<string, number> = {};
    for (const c of customers) {
      if (c.odpId) {
        rec[c.odpId] = (rec[c.odpId] || 0) + 1;
      }
    }
    return rec;
  }, [customers]);

  const nodeOpticsMap = useMemo(() => {
    const rec: Record<string, ReturnType<typeof calculateNodeOpticalBudget>> = {};
    for (const n of nodes) {
      rec[n.id] = calculateNodeOpticalBudget(n, nodeLookup);
    }
    return rec;
  }, [nodes, nodeLookup]);

  const customerOpticsMap = useMemo(() => {
    const rec: Record<string, ReturnType<typeof calculateCustomerOpticalBudget>> = {};
    for (const c of customers) {
      rec[c.id] = calculateCustomerOpticalBudget(c, nodeLookup);
    }
    return rec;
  }, [customers, nodeLookup]);

  const summaryCounts = useMemo(() => {
    let servers = 0;
    let olts = 0;
    let odcs = 0;
    let odps = 0;
    let mcs = 0;
    let aps = 0;
    for (const n of nodes) {
      if (n.type === 'SERVER') servers += 1;
      else if (n.type === 'OLT') olts += 1;
      else if (n.type === 'ODC') odcs += 1;
      else if (n.type === 'ODP') odps += 1;
      else if (n.type === 'MC') mcs += 1;
      else if (n.type === 'AP') aps += 1;
    }
    const linkedCust = customers.filter((c) => Boolean(c.odpId && nodeLookup[c.odpId])).length;
    return {
      servers,
      olts,
      odcs,
      odps,
      mcs,
      aps,
      linkedCust,
      unlinkedCust: customers.length - linkedCust,
    };
  }, [nodes, customers, nodeLookup]);

  const mapCenter = useMemo(() => {
    if (nodes.length > 0) {
      return { lat: nodes[0].lat, lng: nodes[0].lng };
    }
    return DEFAULT_CENTER;
  }, [nodes]);

  const allBounds = useMemo(() => {
    const pts: Array<{ lat: number; lng: number }> = [];
    for (const n of nodes) pts.push({ lat: n.lat, lng: n.lng });
    for (const c of customers) pts.push({ lat: c.lat, lng: c.lng });
    for (const l of salesLeads) {
      if (l.stage !== 'batal' && l.stage !== 'aktif') {
        pts.push({ lat: l.lat, lng: l.lng });
      }
    }
    if (focusedTarget) pts.push({ lat: focusedTarget.lat, lng: focusedTarget.lng });

    if (pts.length === 0) {
      return { hasBounds: false, north: 0, south: 0, east: 0, west: 0 };
    }
    let north = pts[0].lat;
    let south = pts[0].lat;
    let east = pts[0].lng;
    let west = pts[0].lng;
    for (const p of pts) {
      if (p.lat > north) north = p.lat;
      if (p.lat < south) south = p.lat;
      if (p.lng > east) east = p.lng;
      if (p.lng < west) west = p.lng;
    }
    const minPad = 0.002;
    if (north - south < minPad) {
      north += minPad / 2;
      south -= minPad / 2;
    }
    if (east - west < minPad) {
      east += minPad / 2;
      west -= minPad / 2;
    }
    return { hasBounds: true, north, south, east, west };
  }, [nodes, customers, salesLeads, focusedTarget]);

  const forbiddenParentIds = useMemo(() => {
    if (!editingNodeId) return {} as Record<string, boolean>;
    return getDescendantNodeIds(editingNodeId, nodes);
  }, [editingNodeId, nodes]);

  const availableParentNodes = useMemo(
    () => nodes.filter((n) => !forbiddenParentIds[n.id]),
    [nodes, forbiddenParentIds]
  );

  const oltNodesForUplink = useMemo(
    () =>
      availableParentNodes
        .filter((n) => n.type === 'OLT')
        .slice()
        .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })),
    [availableParentNodes]
  );

  const getNodeOltPonInfo = (nodeId: string, directPortLabel?: string) => {
    const target = nodeLookup[nodeId];
    if (!target) return { oltId: '__NO_OLT__', ponKey: '__ALL_PON__' };
    if (target.type === 'OLT') {
      const normPon = normalizePonLabel(directPortLabel);
      return {
        oltId: target.id,
        ponKey: normPon || '__ALL_PON__',
      };
    }
    const optics = nodeOpticsMap[target.id];
    const oltId =
      optics?.oltSourceNodeId && nodeLookup[optics.oltSourceNodeId]
        ? optics.oltSourceNodeId
        : '__NO_OLT__';
    const normPon = normalizePonLabel(optics?.oltSourcePort);
    return {
      oltId,
      ponKey: oltId === '__NO_OLT__' ? '__ALL_PON__' : normPon || '__NO_PON__',
    };
  };

  const ponOptionsForModalOlt = useMemo(() => {
    if (!uplinkFilterOltId || uplinkFilterOltId === '__ALL__' || uplinkFilterOltId === '__NO_OLT__') {
      return [] as Array<{ ponKey: string; count: number; codes: string[] }>;
    }
    const oltNode = nodeLookup[uplinkFilterOltId];
    const maxPorts = Math.max(1, Math.min(64, oltNode?.capacityPorts || 8));
    const map = new Map<string, string[]>();
    for (let i = 1; i <= maxPorts; i += 1) {
      map.set(`PON ${i}`, []);
    }
    for (const n of availableParentNodes) {
      if (n.type === 'OLT' || n.type === 'SERVER') continue;
      const optics = nodeOpticsMap[n.id];
      if (optics?.oltSourceNodeId === uplinkFilterOltId) {
        const norm = normalizePonLabel(optics.oltSourcePort);
        if (norm) {
          const prev = map.get(norm) || [];
          prev.push(n.code);
          map.set(norm, prev);
        }
      }
    }
    return Array.from(map.entries())
      .map(([ponKey, codes]) => ({ ponKey, count: codes.length, codes }))
      .sort((a, b) => a.ponKey.localeCompare(b.ponKey, undefined, { numeric: true }));
  }, [uplinkFilterOltId, nodeLookup, availableParentNodes, nodeOpticsMap]);

  const filteredModalParentNodes = useMemo(() => {
    const showPonFilter =
      (nodeType === 'ODP' || nodeType === 'ODC' || nodeType === 'MC') &&
      oltNodesForUplink.length > 0;
    if (!showPonFilter || uplinkFilterOltId === '__ALL__') {
      return availableParentNodes;
    }
    if (uplinkFilterOltId === '__NO_OLT__') {
      return availableParentNodes.filter((n) => {
        if (n.type === 'OLT') return false;
        const optics = nodeOpticsMap[n.id];
        return !optics?.oltSourceNodeId || !nodeLookup[optics.oltSourceNodeId];
      });
    }
    return availableParentNodes.filter((n) => {
      if (n.id === uplinkFilterOltId) return true;
      if (n.type === 'OLT' || n.type === 'SERVER') return false;
      const optics = nodeOpticsMap[n.id];
      if (!optics || optics.oltSourceNodeId !== uplinkFilterOltId) return false;
      if (uplinkFilterPon === '__ALL_PON__') return true;
      return normalizePonLabel(optics.oltSourcePort) === normalizePonLabel(uplinkFilterPon);
    });
  }, [
    nodeType,
    oltNodesForUplink.length,
    uplinkFilterOltId,
    uplinkFilterPon,
    availableParentNodes,
    nodeOpticsMap,
    nodeLookup,
  ]);

  const oltNodesForMapFilter = useMemo(
    () =>
      nodes
        .filter((n) => n.type === 'OLT')
        .slice()
        .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })),
    [nodes]
  );

  const mapFilterPonOptions = useMemo(() => {
    if (!mapFilterOltId || mapFilterOltId === '__ALL__') return [];
    const olt = nodeLookup[mapFilterOltId];
    const maxP = Math.max(1, Math.min(32, olt?.capacityPorts || 8));
    return Array.from({ length: maxP }, (_, idx) => `PON ${idx + 1}`);
  }, [mapFilterOltId, nodeLookup]);

  const { visibleNodeIdsForMap, visibleCustomerIdsForMap } = useMemo(() => {
    let nodeSet: Set<string> | null = null;
    let custSet: Set<string> | null = null;

    if (mapFilterOltId !== '__ALL__' && nodeLookup[mapFilterOltId]) {
      const oltNode = nodeLookup[mapFilterOltId];
      const nextNodes = new Set<string>([oltNode.id]);
      if (oltNode.parentNodeId && nodeLookup[oltNode.parentNodeId]) {
        nextNodes.add(oltNode.parentNodeId);
      }
      const normFilterPon =
        mapFilterPon !== '__ALL_PON__' ? normalizePonLabel(mapFilterPon) : '';
      for (const n of nodes) {
        if (n.type === 'SERVER' || n.type === 'OLT') continue;
        const opt = nodeOpticsMap[n.id];
        if (opt?.oltSourceNodeId === mapFilterOltId) {
          if (!normFilterPon || normalizePonLabel(opt.oltSourcePort) === normFilterPon) {
            nextNodes.add(n.id);
          }
        }
      }
      nodeSet = nextNodes;
      custSet = new Set(
        customers.filter((c) => c.odpId && nextNodes.has(c.odpId)).map((c) => c.id)
      );
    }

    if (mapOnlyBackbone) {
      const backboneNodes = new Set<string>();
      for (const n of nodes) {
        if (nodeSet && !nodeSet.has(n.id)) continue;
        const meta = parseCableMeta(n.cableWaypoints);
        const isBbNode =
          n.type === 'SERVER' ||
          n.type === 'OLT' ||
          n.type === 'ODC' ||
          n.type === 'MC' ||
          meta.role === 'backbone' ||
          meta.role === 'feeder' ||
          meta.role === 'mc_link' ||
          (n.parentNodeId ? nodeLookup[n.parentNodeId]?.type === 'OLT' : false);
        if (isBbNode) backboneNodes.add(n.id);
      }
      nodeSet = backboneNodes;
      custSet = new Set<string>();
    }

    return { visibleNodeIdsForMap: nodeSet, visibleCustomerIdsForMap: custSet };
  }, [mapFilterOltId, mapFilterPon, mapOnlyBackbone, nodeLookup, nodes, nodeOpticsMap, customers]);

  const highlightedNodeIdsSet = useMemo(
    () => (activeTrace ? new Set(activeTrace.nodeIds) : null),
    [activeTrace]
  );
  const impactedNodeIdsSet = useMemo(
    () => (activeOutageSim ? new Set(activeOutageSim.impactedNodeIds) : null),
    [activeOutageSim]
  );
  const impactedCustomerIdsSet = useMemo(
    () => (activeOutageSim ? new Set(activeOutageSim.impactedCustomerIds) : null),
    [activeOutageSim]
  );

  const measureStats = useMemo(() => {
    if (measurePoints.length < 2) {
      return { totalMeters: 0, recommendedMeters: 0, estimatedLossDb: 0 };
    }
    let total = 0;
    for (let i = 0; i < measurePoints.length - 1; i += 1) {
      total += haversineMeters(measurePoints[i], measurePoints[i + 1]);
    }
    const totalMeters = Math.round(total);
    const recommendedMeters = Math.round(totalMeters * 1.1);
    const estimatedLossDb = Number(((recommendedMeters / 1000) * 0.35).toFixed(2));
    return { totalMeters, recommendedMeters, estimatedLossDb };
  }, [measurePoints]);

  // Live Optical Preview inside Add/Edit Node Modal
  const modalOpticalPreview = useMemo(() => {
    if (!showNodeModal) return null;
    const previewId = editingNodeId || '__preview_node__';
    const existingWps = parseCableWaypoints(nodeCableWaypoints);
    const previewWaypoints = serializeCableData(
      nodeParent ? existingWps : [],
      nodeCableMeta
    );
    const previewNode: NetworkNode = {
      id: previewId,
      code: nodeCode || 'PREVIEW',
      type: nodeType,
      name: nodeName || 'Preview',
      lat: Number(nodeLat) || DEFAULT_CENTER.lat,
      lng: Number(nodeLng) || DEFAULT_CENTER.lng,
      parentNodeId: nodeParent || undefined,
      uplinkPortLabel: nodeParent && nodeUplinkPort.trim() ? nodeUplinkPort.trim() : undefined,
      cableWaypoints: previewWaypoints || undefined,
      splitterMode: nodeSplitterMode,
      splitterSpec: nodeSplitterMode !== 'none' ? nodeSplitterSpec : undefined,
      secondaryRatioSpec: nodeSplitterMode === 'dual_ratio' ? nodeSecondaryRatio : undefined,
      secondaryPlcSpec:
        (nodeSplitterMode === 'ratio' || nodeSplitterMode === 'dual_ratio') &&
        nodeSecondaryPlc !== 'none'
          ? nodeSecondaryPlc
          : undefined,
      branch1Label:
        (nodeSplitterMode === 'ratio' || nodeSplitterMode === 'dual_ratio') &&
        nodeBranch1Label.trim()
          ? nodeBranch1Label.trim()
          : undefined,
      branch2Label:
        nodeSplitterMode === 'dual_ratio' && nodeBranch2Label.trim()
          ? nodeBranch2Label.trim()
          : undefined,
      parentPortBranch: nodeParentBranch,
      oltTxPowerDbm: nodeType === 'OLT' ? Number(nodeOltTxDbm) : undefined,
      oltPonPowers: nodeType === 'OLT' ? serializeOltPonPowers(nodeOltPonPowers) : undefined,
      spliceCount: Number(nodeSpliceCount),
      capacityPorts: Number(nodeCapacity),
      usedPorts: Number(nodeUsedPorts),
      status: nodeStatus,
      coverageRadiusM: Number(nodeRadius),
      area: nodeArea,
      ownerId: uid,
    };
    const tempLookup: Record<string, NetworkNode> = {
      ...nodeLookup,
      [previewId]: previewNode,
    };
    return calculateNodeOpticalBudget(previewNode, tempLookup);
  }, [
    showNodeModal,
    editingNodeId,
    nodeCode,
    nodeType,
    nodeName,
    nodeLat,
    nodeLng,
    nodeParent,
    nodeUplinkPort,
    nodeCableWaypoints,
    nodeCableMeta,
    nodeSplitterMode,
    nodeSplitterSpec,
    nodeSecondaryRatio,
    nodeSecondaryPlc,
    nodeBranch1Label,
    nodeBranch2Label,
    nodeParentBranch,
    nodeOltTxDbm,
    nodeOltPonPowers,
    nodeSpliceCount,
    nodeCapacity,
    nodeUsedPorts,
    nodeStatus,
    nodeRadius,
    nodeArea,
    uid,
    nodeLookup,
  ]);

  // Live Optical Preview inside Customer Link Modal
  const customerModalOpticalPreview = useMemo(() => {
    if (!editingCustomer || !custOdpId || !nodeLookup[custOdpId]) return null;
    const previewCustomer: Customer = {
      ...editingCustomer,
      odpId: custOdpId,
      customerBranch: custBranch,
      lat: Number(custLat) || editingCustomer.lat,
      lng: Number(custLng) || editingCustomer.lng,
    };
    return calculateCustomerOpticalBudget(previewCustomer, nodeLookup);
  }, [editingCustomer, custOdpId, custBranch, custLat, custLng, nodeLookup]);

  const editingCableMetrics = useMemo(() => {
    if (!editingCable) return null;
    const lengthMeters = calculatePathLengthMeters(
      editingCable.start,
      editingCable.waypoints,
      editingCable.end
    );
    const slack = editingCable.meta.slackMeters || 0;
    const attenRate =
      typeof editingCable.meta.attenuationPerKm === 'number' &&
      editingCable.meta.attenuationPerKm > 0
        ? editingCable.meta.attenuationPerKm
        : 0.35;
    const fiberLossDb = Number((((lengthMeters + slack) / 1000) * attenRate).toFixed(2));
    const closureCount = countJointClosures(editingCable.waypoints);
    return {
      lengthMeters,
      slackMeters: slack,
      totalWithSlackMeters: lengthMeters + slack,
      fiberLossDb,
      waypointCount: editingCable.waypoints.length,
      closureCount,
    };
  }, [editingCable]);

  const filteredNodes = useMemo(() => {
    const order: Record<NodeType, number> = {
      SERVER: 0,
      OLT: 1,
      ODC: 2,
      ODP: 3,
      MC: 4,
      AP: 5,
    };
    return nodes
      .filter((n) => nodeTypeFilter === 'ALL' || n.type === nodeTypeFilter)
      .slice()
      .sort((a, b) => order[a.type] - order[b.type] || a.code.localeCompare(b.code));
  }, [nodes, nodeTypeFilter]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    return customers.filter((c) => {
      const isLinked = Boolean(c.odpId && nodeLookup[c.odpId]);
      if (onlyUnlinkedCustomers && isLinked) return false;
      if (!q) return true;
      const linkedNode = c.odpId ? nodeLookup[c.odpId] : undefined;
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.customerCode.toLowerCase().includes(q) ||
        c.pppoeUser.toLowerCase().includes(q) ||
        c.rtRw.toLowerCase().includes(q) ||
        (linkedNode && (linkedNode.code.toLowerCase().includes(q) || linkedNode.name.toLowerCase().includes(q)))
      );
    });
  }, [customers, customerSearch, onlyUnlinkedCustomers, nodeLookup]);

  const rootNodesForTree = useMemo(
    () =>
      nodes
        .filter((n) => !n.parentNodeId || !nodeLookup[n.parentNodeId])
        .slice()
        .sort((a, b) => {
          const order: Record<NodeType, number> = {
            SERVER: 0,
            OLT: 1,
            ODC: 2,
            ODP: 3,
            MC: 4,
            AP: 5,
          };
          return order[a.type] - order[b.type] || a.code.localeCompare(b.code);
        }),
    [nodes, nodeLookup]
  );

  const triggerFocus = (lat: number, lng: number, zoom: number, targetPin?: { label: string }) => {
    setCoordError('');
    setLatInput(lat.toFixed(6));
    setLngInput(lng.toFixed(6));
    setFocusCamera((prev) => ({
      seq: prev.seq + 1,
      lat,
      lng,
      zoom,
    }));
    if (targetPin) {
      const target = { lat, lng, label: targetPin.label };
      setFocusedTarget(target);
      setSelectedPin({ kind: 'target', item: target });
    }
  };

  const handleLatInputChange = (value: string) => {
    const pair = parseCoordinatePair(value);
    if (pair) {
      setLatInput(String(pair.lat));
      setLngInput(String(pair.lng));
      setCoordError('');
      return;
    }
    setLatInput(value);
    if (coordError) setCoordError('');
  };

  const handleFocusSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const pairFromLat = parseCoordinatePair(latInput);
    const lat = pairFromLat ? pairFromLat.lat : Number(latInput.trim().replace(',', '.'));
    const lng = pairFromLat ? pairFromLat.lng : Number(lngInput.trim().replace(',', '.'));

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      latInput.trim() === '' ||
      (!pairFromLat && lngInput.trim() === '')
    ) {
      setCoordError('Masukkan koordinat Latitude dan Longitude yang valid (contoh: -6.2312 dan 106.8535).');
      return;
    }
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      setCoordError('Rentang koordinat tidak valid. Latitude harus -90 s/d 90 dan Longitude -180 s/d 180.');
      return;
    }

    setQuickJumpValue('');
    triggerFocus(lat, lng, focusZoomInput, { label: 'Titik Fokus Koordinat' });
  };

  const handleQuickJump = (value: string) => {
    setQuickJumpValue(value);
    if (!value) return;
    const [kind, id] = value.split(':');
    if (kind === 'node') {
      const node = nodes.find((n) => n.id === id);
      if (node) {
        setFocusedTarget(null);
        setSelectedCable(null);
        triggerFocus(node.lat, node.lng, Math.max(focusZoomInput, 18));
        setSelectedPin({ kind: 'node', item: node });
      }
    } else if (kind === 'customer') {
      const cust = customers.find((c) => c.id === id);
      if (cust) {
        setFocusedTarget(null);
        setSelectedCable(null);
        triggerFocus(cust.lat, cust.lng, Math.max(focusZoomInput, 19));
        setSelectedPin({ kind: 'customer', item: cust });
      }
    } else if (kind === 'lead') {
      const lead = salesLeads.find((l) => l.id === id);
      if (lead) {
        setFocusedTarget(null);
        setSelectedCable(null);
        triggerFocus(lead.lat, lead.lng, Math.max(focusZoomInput, 18));
        setSelectedPin({ kind: 'lead', item: lead });
      }
    }
  };

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) {
      setCoordError('Browser Anda tidak mendukung fitur lokasi GPS.');
      return;
    }
    setCoordError('');
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocatingGps(false);
        setQuickJumpValue('');
        triggerFocus(pos.coords.latitude, pos.coords.longitude, 18, { label: 'Lokasi GPS Saat Ini' });
      },
      () => {
        setLocatingGps(false);
        setCoordError('Tidak dapat mengambil lokasi GPS. Pastikan izin lokasi browser diaktifkan.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleFitAllPoints = () => {
    setCoordError('');
    setQuickJumpValue('');
    setFitAllSeq((s) => s + 1);
  };

  const getDefaultCableMeta = (type: NodeType, parent?: NetworkNode): CableSegmentMeta => {
    if (type === 'SERVER') return {};
    if (type === 'OLT') {
      return {
        role: 'uplink_mikrotik',
        cores: 'Patchcord SFP/UTP',
        installType: 'Indoor',
        tubeColor: 'Biru',
        slackMeters: 5,
        attenuationPerKm: 0.35,
      };
    }
    if (type === 'ODC') {
      return {
        role: 'backbone',
        cores: '24 Core',
        installType: 'Udara',
        tubeColor: 'Biru',
        slackMeters: 25,
        attenuationPerKm: 0.35,
      };
    }
    if (type === 'MC') {
      return {
        role: 'mc_link',
        cores: '2 Core',
        installType: 'Udara',
        tubeColor: 'Oranye',
        slackMeters: 15,
        attenuationPerKm: 0.35,
        mcModel: MC_MODEL_OPTIONS[0],
        mcWavelength: MC_WAVELENGTH_OPTIONS[0],
        mcTxDbm: -3.0,
        mcPowerSource: 'Listrik Pelanggan / Adaptor 5V',
        mcRegenerate: true,
      };
    }
    if (type === 'AP') {
      return {
        role: 'distribusi',
        cores: 'UTP Cat6',
        installType: 'Udara',
        slackMeters: 10,
        attenuationPerKm: 0.35,
      };
    }
    return {
      role: parent?.type === 'OLT' ? 'feeder' : 'distribusi',
      cores: parent?.type === 'OLT' ? '12 Core' : '4 Core',
      installType: 'Udara',
      tubeColor: 'Biru',
      slackMeters: 15,
      attenuationPerKm: 0.35,
    };
  };

  // --- Cable Route Editing Handlers ---
  const startEditingNodeCable = (node: NetworkNode) => {
    if (!node.parentNodeId || !nodeLookup[node.parentNodeId]) return;
    const parent = nodeLookup[node.parentNodeId];
    const waypoints = parseCableWaypoints(node.cableWaypoints);
    const meta = parseCableMeta(node.cableWaypoints);
    const nextJcNum = countJointClosures(waypoints) + 1;
    setMeasureMode(false);
    setAddingMode(false);
    setSelectedPin(null);
    setSelectedCable(null);
    setEditingCable({
      kind: 'node',
      targetId: node.id,
      label: `${parent.code} ──► ${node.code}`,
      start: { lat: parent.lat, lng: parent.lng },
      end: { lat: node.lat, lng: node.lng },
      waypoints,
      meta: {
        ...getDefaultCableMeta(node.type, parent),
        ...meta,
      },
      syncSeq: 1,
      toolMode: 'waypoint',
      nextClosureCode: `JC-${nextJcNum}`,
      nextClosureCores: meta.cores || '24 Core',
    });
    const midLat = (parent.lat + node.lat) / 2;
    const midLng = (parent.lng + node.lng) / 2;
    triggerFocus(midLat, midLng, 18);
  };

  const startEditingCustomerCable = (cust: Customer) => {
    if (!cust.odpId || !nodeLookup[cust.odpId]) return;
    const odp = nodeLookup[cust.odpId];
    const waypoints = parseCableWaypoints(cust.cableWaypoints);
    const meta = parseCableMeta(cust.cableWaypoints);
    setMeasureMode(false);
    setAddingMode(false);
    setSelectedPin(null);
    setSelectedCable(null);
    setEditingCable({
      kind: 'customer',
      targetId: cust.id,
      label: `${odp.code} ──► ${cust.customerCode} (${cust.fullName})`,
      start: { lat: odp.lat, lng: odp.lng },
      end: { lat: cust.lat, lng: cust.lng },
      waypoints,
      meta: {
        role: 'dropcore',
        cores: '1 Core (Dropcore)',
        installType: 'Udara',
        slackMeters: 10,
        attenuationPerKm: 0.35,
        ...meta,
      },
      syncSeq: 1,
      toolMode: 'waypoint',
      nextClosureCode: 'JC-1',
      nextClosureCores: '12 Core',
    });
    const midLat = (odp.lat + cust.lat) / 2;
    const midLng = (odp.lng + cust.lng) / 2;
    triggerFocus(midLat, midLng, 19);
  };

  const appendEditingCablePoint = (pt: LatLngPoint) => {
    setEditingCable((prev) => {
      if (!prev || prev.waypoints.length >= 45) return prev;
      if (prev.kind === 'node' && prev.toolMode === 'jc') {
        const nextCount = countJointClosures(prev.waypoints) + 1;
        const codeToUse = prev.nextClosureCode.trim() || `JC-${nextCount}`;
        const coresToUse = prev.nextClosureCores.trim() || '24 Core';
        return {
          ...prev,
          waypoints: [
            ...prev.waypoints,
            {
              lat: pt.lat,
              lng: pt.lng,
              isClosure: true,
              closureCode: codeToUse,
              closureCores: coresToUse,
            },
          ],
          syncSeq: prev.syncSeq + 1,
          nextClosureCode: `JC-${nextCount + 1}`,
        };
      }
      return {
        ...prev,
        waypoints: [...prev.waypoints, pt],
        syncSeq: prev.syncSeq + 1,
      };
    });
  };

  const handleSaveCableRoute = async () => {
    if (!editingCable) return;
    setSavingCable(true);
    try {
      const serialized = serializeCableData(editingCable.waypoints, editingCable.meta);
      if (editingCable.kind === 'node') {
        await updateNodeCableWaypoints(editingCable.targetId, serialized);
      } else {
        const cust = customers.find((c) => c.id === editingCable.targetId);
        if (cust) {
          await updateCustomerTopologyLink(cust.id, {
            odpId: cust.odpId,
            cableWaypoints: serialized,
          });
        }
      }
      setEditingCable(null);
    } finally {
      setSavingCable(false);
    }
  };

  const pickDefaultParentForType = (type: NodeType): string => {
    if (type === 'SERVER') return '';
    if (type === 'OLT') return nodes.find((n) => n.type === 'SERVER')?.id || '';
    if (type === 'ODC') {
      return (
        nodes.find((n) => n.type === 'OLT')?.id ||
        nodes.find((n) => n.type === 'SERVER')?.id ||
        ''
      );
    }
    if (type === 'MC') {
      return (
        nodes.find((n) => n.type === 'ODP')?.id ||
        nodes.find((n) => n.type === 'ODC')?.id ||
        nodes.find((n) => n.type === 'OLT')?.id ||
        nodes.find((n) => n.type === 'SERVER')?.id ||
        nodes[0]?.id ||
        ''
      );
    }
    return (
      nodes.find((n) => n.type === 'ODC')?.id ||
      nodes.find((n) => n.type === 'OLT')?.id ||
      nodes[0]?.id ||
      ''
    );
  };

  const applyRouterPreset = (routerId: string) => {
    setNodeRouterId(routerId);
    const router = routerLookup[routerId];
    if (!router) return;
    const rawCode = (router.identity || router.name)
      .toUpperCase()
      .replace(/[^A-Z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 18);
    setNodeCode(rawCode ? `SRV-${rawCode}`.slice(0, 32) : `SRV-${router.id.slice(-4).toUpperCase()}`);
    setNodeName(router.name);
    setNodeStatus(
      router.status === 'terhubung'
        ? 'online'
        : router.status === 'gangguan'
        ? 'warning'
        : 'offline'
    );
  };

  const suggestNextOltPonPort = (oltId: string, excludeNodeId?: string | null): string => {
    const parent = nodeLookup[oltId];
    if (!parent || parent.type !== 'OLT') return '';
    const used = new Set(
      nodes
        .filter((n) => n.parentNodeId === oltId && n.id !== excludeNodeId && n.uplinkPortLabel)
        .map((n) => (n.uplinkPortLabel || '').trim().toUpperCase())
    );
    const maxPorts = Math.max(1, Math.min(64, parent.capacityPorts || 8));
    for (let p = 1; p <= maxPorts; p += 1) {
      const candidate = `PON ${p}`;
      if (!used.has(candidate)) return candidate;
    }
    return 'PON 1';
  };

  const syncUplinkFilterState = (
    targetType: NodeType,
    parentId: string,
    portLabel: string
  ) => {
    const supportsFilter = targetType === 'ODP' || targetType === 'ODC' || targetType === 'MC';
    const hasOlts = nodes.some((n) => n.type === 'OLT');
    if (!supportsFilter || !hasOlts) {
      setUplinkFilterOltId('__ALL__');
      setUplinkFilterPon('__ALL_PON__');
      return;
    }
    if (parentId) {
      const info = getNodeOltPonInfo(parentId, portLabel);
      setUplinkFilterOltId(info.oltId);
      setUplinkFilterPon(info.ponKey);
      return;
    }
    const firstOlt = nodes
      .filter((n) => n.type === 'OLT')
      .slice()
      .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))[0];
    if (firstOlt && targetType === 'ODP') {
      setUplinkFilterOltId(firstOlt.id);
      setUplinkFilterPon('PON 1');
    } else {
      setUplinkFilterOltId('__ALL__');
      setUplinkFilterPon('__ALL_PON__');
    }
  };

  const openCreateNodeModal = (
    presetType: NodeType,
    coords?: { lat: number; lng: number },
    presetParentNode?: NetworkNode
  ) => {
    const baseLat = coords?.lat ?? focusedTarget?.lat ?? mapCenter.lat;
    const baseLng = coords?.lng ?? focusedTarget?.lng ?? mapCenter.lng;
    const defaultParent = presetParentNode?.id || pickDefaultParentForType(presetType);
    const parentObj = defaultParent ? nodeLookup[defaultParent] : undefined;
    const defaultUplinkPort = defaultParent ? suggestNextOltPonPort(defaultParent, null) : '';

    setEditingNodeId(null);
    setNodeModalError('');
    setConfirmDeleteNodeId(null);
    setNodeType(presetType);
    setNodeLat(Number(baseLat.toFixed(6)));
    setNodeLng(Number(baseLng.toFixed(6)));
    setNodeCapacity(NODE_DEFAULT_CAPACITY[presetType]);
    setNodeUsedPorts(0);
    setNodeRadius(NODE_DEFAULT_RADIUS[presetType]);
    setNodeStatus('online');
    setNodeArea(presetParentNode?.area || 'RW 05');
    setNodeParent(defaultParent);
    setNodeUplinkPort(defaultUplinkPort);
    syncUplinkFilterState(presetType, defaultParent, defaultUplinkPort);
    setNodeCableWaypoints('');
    setNodeCableMeta(getDefaultCableMeta(presetType, parentObj));
    setNodeOltTxDbm(7.0);
    setNodeOltPonPowers({});
    setNodeSpliceCount(2);
    setNodeParentBranch('auto');
    setNodeSecondaryRatio('20:80');
    setNodeBranch1Label('');
    setNodeBranch2Label('');

    if (presetType === 'ODP') {
      setNodeSplitterMode('plc');
      setNodeSplitterSpec('1:8');
      setNodeSecondaryPlc('none');
    } else if (presetType === 'ODC') {
      setNodeSplitterMode('plc');
      setNodeSplitterSpec('1:4');
      setNodeSecondaryPlc('none');
    } else {
      setNodeSplitterMode('none');
      setNodeSplitterSpec('1:8');
      setNodeSecondaryPlc('none');
    }

    if (presetType === 'SERVER') {
      const firstUnmapped =
        mikrotikRouters.find((r) => !mappedRouterIds[r.id]) || mikrotikRouters[0];
      if (firstUnmapped) {
        applyRouterPreset(firstUnmapped.id);
      } else {
        setNodeRouterId('');
        setNodeCode(`SRV-CORE-${String(nodes.length + 1).padStart(2, '0')}`);
        setNodeName('Server Router MikroTik');
      }
    } else {
      setNodeRouterId('');
      setNodeCode('');
      setNodeName('');
    }
    setShowNodeModal(true);
  };

  const openEditNodeModal = (node: NetworkNode) => {
    setEditingNodeId(node.id);
    setNodeModalError('');
    setConfirmDeleteNodeId(null);
    setNodeType(node.type);
    setNodeCode(node.code);
    setNodeName(node.name);
    setNodeRouterId(node.mikrotikRouterId || '');
    setNodeArea(node.area);
    setNodeCapacity(node.capacityPorts);
    setNodeUsedPorts(node.usedPorts);
    setNodeRadius(node.coverageRadiusM);
    setNodeStatus(node.status);
    setNodeLat(Number(node.lat.toFixed(6)));
    setNodeLng(Number(node.lng.toFixed(6)));
    setNodeParent(node.parentNodeId || '');
    setNodeUplinkPort(node.uplinkPortLabel || '');
    syncUplinkFilterState(node.type, node.parentNodeId || '', node.uplinkPortLabel || '');
    setNodeCableWaypoints(node.cableWaypoints || '');
    const parsedMeta = parseCableMeta(node.cableWaypoints);
    const parentObj = node.parentNodeId ? nodeLookup[node.parentNodeId] : undefined;
    setNodeCableMeta({
      ...getDefaultCableMeta(node.type, parentObj),
      ...parsedMeta,
    });
    const mode = node.splitterMode || 'none';
    setNodeSplitterMode(mode);
    setNodeSplitterSpec(
      node.splitterSpec ||
        (mode === 'dual_ratio' ? '50:50' : mode === 'ratio' ? '10:90' : '1:8')
    );
    setNodeSecondaryRatio(node.secondaryRatioSpec || '20:80');
    setNodeSecondaryPlc(node.secondaryPlcSpec || 'none');
    setNodeBranch1Label(node.branch1Label || '');
    setNodeBranch2Label(node.branch2Label || '');
    setNodeParentBranch(node.parentPortBranch || 'auto');
    setNodeOltTxDbm(typeof node.oltTxPowerDbm === 'number' ? node.oltTxPowerDbm : 7.0);
    setNodeOltPonPowers(parseOltPonPowers(node.oltPonPowers));
    setNodeSpliceCount(typeof node.spliceCount === 'number' ? node.spliceCount : 2);
    setShowNodeModal(true);
  };

  const handleNodeTypeChange = (nextType: NodeType) => {
    setNodeType(nextType);
    if (!editingNodeId) {
      setNodeCapacity(NODE_DEFAULT_CAPACITY[nextType]);
      setNodeRadius(NODE_DEFAULT_RADIUS[nextType]);
      const nextParent = pickDefaultParentForType(nextType);
      const nextPort = nextParent ? suggestNextOltPonPort(nextParent, null) : '';
      setNodeParent(nextParent);
      setNodeUplinkPort(nextPort);
      syncUplinkFilterState(nextType, nextParent, nextPort);
      setNodeCableMeta(
        getDefaultCableMeta(nextType, nextParent ? nodeLookup[nextParent] : undefined)
      );
      if (nextType === 'ODP') {
        setNodeSplitterMode('plc');
        setNodeSplitterSpec('1:8');
      } else if (nextType === 'ODC') {
        setNodeSplitterMode('plc');
        setNodeSplitterSpec('1:4');
      } else {
        setNodeSplitterMode('none');
      }
      if (nextType === 'SERVER' && !nodeRouterId && mikrotikRouters.length > 0) {
        const firstUnmapped =
          mikrotikRouters.find((r) => !mappedRouterIds[r.id]) || mikrotikRouters[0];
        if (firstUnmapped) applyRouterPreset(firstUnmapped.id);
      } else if (nextType !== 'SERVER') {
        setNodeRouterId('');
      }
    } else {
      syncUplinkFilterState(nextType, nodeParent, nodeUplinkPort);
      if (nextType !== 'SERVER') {
        setNodeRouterId('');
      }
    }
  };

  const handleNodeParentChange = (nextParentId: string) => {
    setNodeParent(nextParentId);
    const parent = nextParentId ? nodeLookup[nextParentId] : undefined;
    if (parent?.type === 'OLT') {
      if (
        uplinkFilterOltId === parent.id &&
        uplinkFilterPon !== '__ALL_PON__' &&
        uplinkFilterPon !== '__NO_PON__'
      ) {
        setNodeUplinkPort(uplinkFilterPon);
      } else if (!nodeUplinkPort.trim()) {
        setNodeUplinkPort(suggestNextOltPonPort(parent.id, editingNodeId));
      }
    } else if (!nextParentId) {
      setNodeUplinkPort('');
    }
    if (parent?.splitterMode === 'dual_ratio') {
      setNodeParentBranch('ratio1_tap');
    } else if (parent?.splitterMode === 'ratio') {
      setNodeParentBranch('thru');
    } else {
      setNodeParentBranch('auto');
    }
  };

  const handleFilterOltChange = (nextOltId: string) => {
    setUplinkFilterOltId(nextOltId);
    if (nextOltId === '__ALL__') {
      setUplinkFilterPon('__ALL_PON__');
      return;
    }
    if (nextOltId === '__NO_OLT__') {
      setUplinkFilterPon('__ALL_PON__');
      const curInfo = nodeParent ? getNodeOltPonInfo(nodeParent, nodeUplinkPort) : null;
      if (!curInfo || curInfo.oltId !== '__NO_OLT__') {
        const nonOlt = availableParentNodes.find(
          (n) => n.type !== 'OLT' && (!nodeOpticsMap[n.id]?.oltSourceNodeId)
        );
        handleNodeParentChange(nonOlt?.id || '');
      }
      return;
    }
    const defaultPon = 'PON 1';
    setUplinkFilterPon(defaultPon);
    const matchingChild = availableParentNodes.find((n) => {
      if (n.type === 'OLT' || n.type === 'SERVER') return false;
      const opt = nodeOpticsMap[n.id];
      return (
        opt?.oltSourceNodeId === nextOltId &&
        normalizePonLabel(opt.oltSourcePort) === defaultPon
      );
    });
    if (matchingChild) {
      handleNodeParentChange(matchingChild.id);
    } else {
      setNodeParent(nextOltId);
      setNodeUplinkPort(defaultPon);
      setNodeParentBranch('auto');
    }
  };

  const handleFilterPonChange = (nextPon: string) => {
    setUplinkFilterPon(nextPon);
    if (!uplinkFilterOltId || uplinkFilterOltId === '__ALL__' || uplinkFilterOltId === '__NO_OLT__') {
      return;
    }
    if (nextPon === '__ALL_PON__') {
      return;
    }
    if (nodeParent === uplinkFilterOltId) {
      setNodeUplinkPort(nextPon);
      return;
    }
    const curOpt = nodeParent ? nodeOpticsMap[nodeParent] : undefined;
    const stillMatches =
      curOpt?.oltSourceNodeId === uplinkFilterOltId &&
      normalizePonLabel(curOpt.oltSourcePort) === normalizePonLabel(nextPon);
    if (!stillMatches) {
      const matchingChild = availableParentNodes.find((n) => {
        if (n.type === 'OLT' || n.type === 'SERVER') return false;
        const opt = nodeOpticsMap[n.id];
        return (
          opt?.oltSourceNodeId === uplinkFilterOltId &&
          normalizePonLabel(opt.oltSourcePort) === normalizePonLabel(nextPon)
        );
      });
      if (matchingChild) {
        handleNodeParentChange(matchingChild.id);
      } else {
        setNodeParent(uplinkFilterOltId);
        setNodeUplinkPort(nextPon);
        setNodeParentBranch('auto');
      }
    }
  };

  const handleSplitterModeChange = (mode: SplitterMode) => {
    setNodeSplitterMode(mode);
    if (mode === 'plc') {
      if (!PLC_SPLITTERS.some((s) => s.code === nodeSplitterSpec)) {
        setNodeSplitterSpec('1:8');
      }
      setNodeSecondaryPlc('none');
    } else if (mode === 'ratio') {
      if (!RATIO_SPLITTERS.some((s) => s.code === nodeSplitterSpec)) {
        setNodeSplitterSpec('10:90');
      }
    } else if (mode === 'dual_ratio') {
      if (!RATIO_SPLITTERS.some((s) => s.code === nodeSplitterSpec)) {
        setNodeSplitterSpec('50:50');
      }
      if (!RATIO_SPLITTERS.some((s) => s.code === nodeSecondaryRatio)) {
        setNodeSecondaryRatio('20:80');
      }
    }
  };

  const saveNodeCore = async (drawCableAfterSave: boolean) => {
    setNodeModalError('');
    if (nodeCode.trim().length < 2 || nodeName.trim().length < 2) {
      setNodeModalError('Kode dan Nama Node minimal 2 karakter.');
      return;
    }
    if (
      !Number.isFinite(nodeLat) ||
      !Number.isFinite(nodeLng) ||
      nodeLat < -90 ||
      nodeLat > 90 ||
      nodeLng < -180 ||
      nodeLng > 180
    ) {
      setNodeModalError('Koordinat Latitude/Longitude tidak valid.');
      return;
    }
    if (editingNodeId && nodeParent && forbiddenParentIds[nodeParent]) {
      setNodeModalError('Tidak dapat memilih node ini sendiri atau turunannya sebagai Uplink.');
      return;
    }

    setSavingNode(true);
    try {
      const existingWps = nodeParent ? parseCableWaypoints(nodeCableWaypoints) : [];
      const serializedCable =
        nodeParent || nodeType === 'MC'
          ? serializeCableData(existingWps, nodeCableMeta)
          : '';
      const payload = {
        code: nodeCode.trim(),
        name: nodeName.trim(),
        type: nodeType,
        lat: Number(nodeLat),
        lng: Number(nodeLng),
        parentNodeId: nodeParent || undefined,
        uplinkPortLabel: nodeParent && nodeUplinkPort.trim() ? nodeUplinkPort.trim() : undefined,
        mikrotikRouterId: nodeType === 'SERVER' && nodeRouterId ? nodeRouterId : undefined,
        cableWaypoints: serializedCable || (editingNodeId ? '' : undefined),
        splitterMode: nodeSplitterMode,
        splitterSpec: nodeSplitterMode !== 'none' ? nodeSplitterSpec : undefined,
        secondaryRatioSpec: nodeSplitterMode === 'dual_ratio' ? nodeSecondaryRatio : undefined,
        secondaryPlcSpec:
          (nodeSplitterMode === 'ratio' || nodeSplitterMode === 'dual_ratio') &&
          nodeSecondaryPlc !== 'none'
            ? nodeSecondaryPlc
            : undefined,
        branch1Label:
          (nodeSplitterMode === 'ratio' || nodeSplitterMode === 'dual_ratio') &&
          nodeBranch1Label.trim()
            ? nodeBranch1Label.trim()
            : undefined,
        branch2Label:
          nodeSplitterMode === 'dual_ratio' && nodeBranch2Label.trim()
            ? nodeBranch2Label.trim()
            : undefined,
        parentPortBranch: nodeParentBranch,
        oltTxPowerDbm: nodeType === 'OLT' ? Number(nodeOltTxDbm) : undefined,
        oltPonPowers:
          nodeType === 'OLT' ? serializeOltPonPowers(nodeOltPonPowers) : undefined,
        spliceCount: Math.max(0, Math.min(20, Math.round(Number(nodeSpliceCount)))),
        capacityPorts: Math.max(0, Math.round(Number(nodeCapacity))),
        usedPorts: Math.max(0, Math.round(Number(nodeUsedPorts))),
        status: nodeStatus,
        coverageRadiusM: Math.max(0, Math.round(Number(nodeRadius))),
        area: nodeArea.trim() || 'Area Utama',
      };

      let savedId = editingNodeId || '';
      if (editingNodeId) {
        await updateNetworkNode(editingNodeId, payload);
      } else {
        savedId = await createNetworkNode(uid, payload);
      }
      const parentForCable = nodeParent ? nodeLookup[nodeParent] : undefined;
      setShowNodeModal(false);
      setAddingMode(false);
      setEditingNodeId(null);
      setSelectedPin(null);

      if (drawCableAfterSave && savedId && parentForCable) {
        const wps = parseCableWaypoints(payload.cableWaypoints);
        const meta = parseCableMeta(payload.cableWaypoints);
        setSelectedCable(null);
        setEditingCable({
          kind: 'node',
          targetId: savedId,
          label: `${parentForCable.code} ──► ${payload.code}`,
          start: { lat: parentForCable.lat, lng: parentForCable.lng },
          end: { lat: payload.lat, lng: payload.lng },
          waypoints: wps,
          meta,
          syncSeq: 1,
          toolMode: 'waypoint',
          nextClosureCode: `JC-${String(wps.filter((w) => w.isClosure).length + 1).padStart(2, '0')}`,
          nextClosureCores: meta.cores || '12 Core',
        });
        triggerFocus((parentForCable.lat + payload.lat) / 2, (parentForCable.lng + payload.lng) / 2, 18);
      }
    } finally {
      setSavingNode(false);
    }
  };

  const handleSaveNode = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveNodeCore(false);
  };

  const handleDeleteNode = async (node: NetworkNode) => {
    setDeletingNodeId(node.id);
    try {
      await deleteNetworkNode(node.id, nodes, customers);
      setConfirmDeleteNodeId(null);
      if (editingNodeId === node.id) {
        setShowNodeModal(false);
        setEditingNodeId(null);
      }
      if (selectedPin?.kind === 'node' && selectedPin.item.id === node.id) {
        setSelectedPin(null);
      }
    } finally {
      setDeletingNodeId(null);
    }
  };

  const handleUnlinkNodeParent = async (node: NetworkNode) => {
    await updateNetworkNode(node.id, {
      code: node.code,
      type: node.type,
      name: node.name,
      lat: node.lat,
      lng: node.lng,
      parentNodeId: undefined,
      uplinkPortLabel: undefined,
      cableWaypoints: '',
      mikrotikRouterId: node.mikrotikRouterId,
      splitterMode: node.splitterMode,
      splitterSpec: node.splitterSpec,
      secondaryRatioSpec: node.secondaryRatioSpec,
      secondaryPlcSpec: node.secondaryPlcSpec,
      branch1Label: node.branch1Label,
      branch2Label: node.branch2Label,
      parentPortBranch: node.parentPortBranch,
      oltTxPowerDbm: node.oltTxPowerDbm,
      oltPonPowers: node.oltPonPowers,
      spliceCount: node.spliceCount,
      capacityPorts: node.capacityPorts,
      usedPorts: node.usedPorts,
      status: node.status,
      coverageRadiusM: node.coverageRadiusM,
      area: node.area,
    });
    setConfirmUnlinkNodeId(null);
  };

  const openEditCustomerModal = (cust: Customer) => {
    setEditingCustomer(cust);
    const linkedOdp = cust.odpId ? nodeLookup[cust.odpId] : undefined;
    setCustOdpId(cust.odpId || '');
    setCustOdpPortNumber(
      linkedOdp ? cust.odpPortNumber ?? pickFirstAvailableOdpPort(linkedOdp, customers, cust.id) : undefined
    );
    setCustBranch(
      cust.customerBranch || (linkedOdp?.splitterMode === 'dual_ratio' ? 'ratio2_tap' : 'tap')
    );
    setCustLat(Number(cust.lat.toFixed(6)));
    setCustLng(Number(cust.lng.toFixed(6)));
    setCustomerLinkError('');
  };

  const saveCustomerLinkCore = async (drawCableAfterSave: boolean) => {
    if (!editingCustomer) return;
    if (
      !Number.isFinite(custLat) ||
      !Number.isFinite(custLng) ||
      custLat < -90 ||
      custLat > 90 ||
      custLng < -180 ||
      custLng > 180
    ) {
      setCustomerLinkError('Koordinat pelanggan tidak valid.');
      return;
    }
    setSavingCustomerLink(true);
    try {
      const targetCustomer = editingCustomer;
      const prevOdp = targetCustomer.odpId ? nodeLookup[targetCustomer.odpId] || null : null;
      const nextOdp = custOdpId ? nodeLookup[custOdpId] || null : null;
      await updateCustomerTopologyLink(targetCustomer.id, {
        odpId: custOdpId,
        odpPortNumber: nextOdp
          ? custOdpPortNumber ?? pickFirstAvailableOdpPort(nextOdp, customers, targetCustomer.id)
          : undefined,
        lat: Number(custLat),
        lng: Number(custLng),
        customerBranch: custBranch,
        previousOdpNode: prevOdp,
        nextOdpNode: nextOdp,
        ...(custOdpId ? {} : { cableWaypoints: '' }),
      });
      setEditingCustomer(null);
      setSelectedPin(null);

      if (drawCableAfterSave && nextOdp) {
        const wps = parseCableWaypoints(targetCustomer.cableWaypoints);
        const meta = parseCableMeta(targetCustomer.cableWaypoints);
        setSelectedCable(null);
        setEditingCable({
          kind: 'customer',
          targetId: targetCustomer.id,
          label: `${nextOdp.code} ──► ${targetCustomer.customerCode} (${targetCustomer.fullName})`,
          start: { lat: nextOdp.lat, lng: nextOdp.lng },
          end: { lat: Number(custLat), lng: Number(custLng) },
          waypoints: wps,
          meta: {
            role: 'dropcore',
            cores: '1 Core (Dropcore)',
            installType: 'Udara',
            slackMeters: 10,
            ...meta,
          },
          syncSeq: 1,
          toolMode: 'waypoint',
          nextClosureCode: `JC-${String(wps.filter((w) => w.isClosure).length + 1).padStart(2, '0')}`,
          nextClosureCores: '12 Core',
        });
        triggerFocus((nextOdp.lat + Number(custLat)) / 2, (nextOdp.lng + Number(custLng)) / 2, 19);
      }
    } finally {
      setSavingCustomerLink(false);
    }
  };

  const handleSaveCustomerLink = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveCustomerLinkCore(false);
  };

  const handleUnlinkCustomer = async (custId: string) => {
    const cust = customers.find((c) => c.id === custId);
    const prevOdp = cust?.odpId ? nodeLookup[cust.odpId] || null : null;
    await updateCustomerTopologyLink(custId, {
      odpId: '',
      cableWaypoints: '',
      previousOdpNode: prevOdp,
      nextOdpNode: null,
    });
    setConfirmUnlinkCustomerId(null);
    if (selectedPin?.kind === 'customer' && selectedPin.item.id === custId) {
      setSelectedPin(null);
    }
  };

  // --- Contextual Spawn, Quick-Attach, Trace, Outage & Wizard Handlers ---
  const handleSpawnChildNode = (parent: NetworkNode, childType: NodeType) => {
    setSelectedPin(null);
    const offsetLat = Number((parent.lat + 0.00045).toFixed(6));
    const offsetLng = Number((parent.lng + 0.00045).toFixed(6));
    openCreateNodeModal(childType, { lat: offsetLat, lng: offsetLng }, parent);
  };

  const openQuickAttachCustomerModal = (odpNode: NetworkNode) => {
    setSelectedPin(null);
    setQuickAttachTargetNode(odpNode);
    const unlinked = customers.filter((c) => !c.odpId || !nodeLookup[c.odpId]);
    const initialCust = unlinked[0] || customers[0];
    setQuickAttachCustId(initialCust?.id || '');
    setQuickAttachPort(pickFirstAvailableOdpPort(odpNode, customers, initialCust?.id));
    const existingCount = customers.filter((c) => c.odpId === odpNode.id).length;
    setQuickAttachDropCode(`DC-${odpNode.code}-${String(existingCount + 1).padStart(2, '0')}`.slice(0, 24));
    setQuickAttachDropSlack(10);
  };

  const handleSaveQuickAttach = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickAttachTargetNode || !quickAttachCustId) return;
    const targetCustomer = customers.find((c) => c.id === quickAttachCustId);
    if (!targetCustomer) return;

    setSavingQuickAttach(true);
    try {
      const prevOdp = targetCustomer.odpId ? nodeLookup[targetCustomer.odpId] || null : null;
      const existingWps = parseCableWaypoints(targetCustomer.cableWaypoints);
      const existingMeta = parseCableMeta(targetCustomer.cableWaypoints);
      const serialized = serializeCableData(existingWps, {
        ...existingMeta,
        role: 'dropcore',
        cableCode: quickAttachDropCode.trim() || undefined,
        cores: '1 Core (Dropcore)',
        installType: 'Udara',
        slackMeters: Math.max(0, Number(quickAttachDropSlack) || 0),
      });
      await updateCustomerTopologyLink(targetCustomer.id, {
        odpId: quickAttachTargetNode.id,
        odpPortNumber:
          quickAttachPort ??
          pickFirstAvailableOdpPort(quickAttachTargetNode, customers, targetCustomer.id),
        customerBranch:
          quickAttachTargetNode.splitterMode === 'dual_ratio' ? 'ratio2_tap' : 'tap',
        cableWaypoints: serialized,
        previousOdpNode: prevOdp,
        nextOdpNode: quickAttachTargetNode,
      });
      setQuickAttachTargetNode(null);
      triggerFocus(targetCustomer.lat, targetCustomer.lng, 19);
    } finally {
      setSavingQuickAttach(false);
    }
  };

  const handleTraceTarget = (
    target: { kind: 'node'; nodeId: string } | { kind: 'customer'; customer: Customer }
  ) => {
    const trace = buildFullChainTrace(target, nodeLookup);
    if (!trace) return;
    setActiveTrace(trace);
    setActiveOutageSim(null);
    if (target.kind === 'customer') {
      triggerFocus(target.customer.lat, target.customer.lng, 18);
    } else if (nodeLookup[target.nodeId]) {
      const n = nodeLookup[target.nodeId];
      triggerFocus(n.lat, n.lng, 18);
    }
  };

  const handleSimulateOutage = (nodeId: string, ponPort?: string) => {
    const sim = computeOutageImpact(nodeId, nodes, customers, ponPort);
    if (!sim) return;
    setActiveOutageSim(sim);
    setActiveTrace(null);
    const rootNode = nodeLookup[nodeId];
    if (rootNode) {
      triggerFocus(rootNode.lat, rootNode.lng, 17);
    }
  };

  const handleWizardCompleted = (result: WizardChainCompletedPayload) => {
    setShowChainWizard(false);
    triggerFocus(result.focusLat, result.focusLng, 18);
  };

  const handleAuditFixIssue = (issue: TopologyAuditIssue) => {
    if (issue.targetKind === 'router') {
      openCreateNodeModal('SERVER');
      if (issue.targetId && routerLookup[issue.targetId]) {
        applyRouterPreset(issue.targetId);
      }
      return;
    }
    if (issue.targetKind === 'node' && issue.targetId && nodeLookup[issue.targetId]) {
      openEditNodeModal(nodeLookup[issue.targetId]);
      return;
    }
    if (issue.targetKind === 'customer' && issue.targetId) {
      const cust = customers.find((c) => c.id === issue.targetId);
      if (cust) openEditCustomerModal(cust);
    }
  };

  const renderTreeBranch = (node: NetworkNode, depth: number): React.ReactNode => {
    const childNodes = nodes
      .filter((n) => n.parentNodeId === node.id)
      .slice()
      .sort((a, b) => a.code.localeCompare(b.code));
    const directCustomers = customers
      .filter((c) => c.odpId === node.id)
      .slice()
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
    const linkedRouter =
      node.type === 'SERVER' && node.mikrotikRouterId
        ? routerLookup[node.mikrotikRouterId]
        : undefined;
    const optics = nodeOpticsMap[node.id];
    const sigGrade = optics ? getOpticalSignalGrade(optics.dropPortDbm) : null;

    const parentNode = node.parentNodeId ? nodeLookup[node.parentNodeId] : undefined;
    const branchLabel = parentNode ? formatBranchBadge(parentNode, node.parentPortBranch) : '';

    return (
      <div key={node.id} className={depth > 0 ? 'ml-5 pl-3 border-l border-slate-200 mt-2' : 'mt-2'}>
        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span
              className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${getNodeBadgeClass(node.type)}`}
            >
              {node.type}
            </span>
            {node.uplinkPortLabel && (
              <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded border bg-indigo-50 text-indigo-800 border-indigo-200">
                {node.uplinkPortLabel}
              </span>
            )}
            {branchLabel && (
              <span className="px-1.5 py-0.5 text-[10px] font-medium rounded border bg-violet-50 text-violet-800 border-violet-200">
                {branchLabel}
              </span>
            )}
            <span className="font-mono text-xs font-semibold text-slate-900">{node.code}</span>
            <span className="text-xs text-slate-700 truncate">{node.name}</span>
            {linkedRouter && (
              <span className="text-[11px] font-mono text-violet-700 bg-violet-50 border border-violet-200 rounded px-1.5 py-0.5">
                {linkedRouter.host}:{linkedRouter.apiPort} ({linkedRouter.status})
              </span>
            )}
            {node.type !== 'SERVER' && node.type !== 'OLT' && optics?.oltSourceCode && optics?.oltSourcePort && !node.uplinkPortLabel && (
              <span className="text-[10px] font-mono bg-indigo-50/70 text-indigo-800 border border-indigo-200 rounded px-1.5 py-0.5">
                {optics.oltSourceCode} · {optics.oltSourcePort}
              </span>
            )}
            {node.type !== 'SERVER' && (
              <span className="text-[11px] bg-white border border-slate-200 text-slate-700 rounded px-1.5 py-0.5">
                {formatSplitterSummary(node)}
              </span>
            )}
            {node.type !== 'SERVER' && optics && sigGrade && (
              <span className={`text-[11px] font-mono border rounded px-1.5 py-0.5 ${sigGrade.badgeClass}`}>
                Drop: {optics.dropPortDbm} dBm
              </span>
            )}
            {node.splitterMode === 'dual_ratio' && optics && optics.branch1Dbm !== null && optics.branch2Dbm !== null && (
              <span className="text-[10px] font-mono bg-violet-50 border border-violet-200 text-violet-800 rounded px-1.5 py-0.5">
                {optics.branch1Label}: {optics.branch1Dbm} dBm | {optics.branch2Label}: {optics.branch2Dbm} dBm
              </span>
            )}
            <span className="text-[11px] text-slate-500">
              ({childNodes.length} sub-node · {directCustomers.length} pelanggan)
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => triggerFocus(node.lat, node.lng, 18)}
              className="px-2 py-1 text-[11px] font-medium text-sky-700 bg-white border border-slate-200 rounded hover:bg-sky-50"
            >
              Fokus
            </button>
            {isAdmin && node.parentNodeId && nodeLookup[node.parentNodeId] && (
              <button
                type="button"
                onClick={() => startEditingNodeCable(node)}
                className="px-2 py-1 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100"
              >
                Edit Jalur Kabel
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                onClick={() => openEditNodeModal(node)}
                className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-100"
              >
                Edit Node
              </button>
            )}
          </div>
        </div>

        {directCustomers.length > 0 && (
          <div className="ml-5 pl-3 border-l border-emerald-200 mt-1.5 space-y-1">
            {directCustomers.map((cust) => {
              const custOptics = customerOpticsMap[cust.id];
              const custGrade = custOptics ? getOpticalSignalGrade(custOptics.estimatedRxDbm) : null;
              return (
                <div
                  key={cust.id}
                  className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        cust.billingStatus === 'lunas'
                          ? 'bg-emerald-500'
                          : cust.billingStatus === 'isolir'
                          ? 'bg-red-500'
                          : 'bg-amber-500'
                      }`}
                    />
                    <span className="font-mono text-[11px] text-slate-500">{cust.customerCode}</span>
                    <span className="font-medium text-slate-900">{cust.fullName}</span>
                    {custOptics && custGrade && (
                      <span className={`text-[10px] font-mono border rounded px-1.5 py-0.5 ${custGrade.badgeClass}`}>
                        {custOptics.estimatedRxDbm} dBm · {custOptics.dropLengthMeters} m dropcore
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => triggerFocus(cust.lat, cust.lng, 19)}
                      className="px-2 py-0.5 text-[11px] text-sky-700 hover:bg-sky-50 rounded border border-slate-200"
                    >
                      Fokus
                    </button>
                    {isAdmin && (
                      <>
                        <button
                          type="button"
                          onClick={() => startEditingCustomerCable(cust)}
                          className="px-2 py-0.5 text-[11px] text-amber-800 bg-amber-50 hover:bg-amber-100 rounded border border-amber-200"
                        >
                          Edit Kabel
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditCustomerModal(cust)}
                          className="px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-100 rounded border border-slate-200"
                        >
                          Ubah ODP
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {childNodes.map((child) => renderTreeBranch(child, depth + 1))}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Map Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 mr-1">
              <Layers className="w-4 h-4 text-slate-400" />
              Layer Peta:
            </span>
            {(
              [
                { label: `Server & Node (${nodes.length})`, active: showNodes, toggle: () => setShowNodes((v) => !v) },
                { label: `Pelanggan (${customers.length})`, active: showCustomers, toggle: () => setShowCustomers((v) => !v) },
                { label: `Prospek Sales (${salesLeads.length})`, active: showLeads, toggle: () => setShowLeads((v) => !v) },
                { label: 'Jalur Kabel', active: showFibers, toggle: () => setShowFibers((v) => !v) },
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

          <div className="flex flex-wrap items-center gap-2">
            {addingMode ? (
              <span className="text-xs font-medium text-sky-700">
                Klik lokasi di peta untuk titik {pendingMapPickType} baru...
              </span>
            ) : null}
            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setAddingMode(false);
                    setMeasureMode(false);
                    setShowChainWizard(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <Wand2 className="w-3.5 h-3.5 text-sky-300" />
                  + Wizard Rantai Topologi
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddingMode(false);
                    setMeasureMode(false);
                    setEditingCable(null);
                    openCreateNodeModal('SERVER');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-violet-600 text-white hover:bg-violet-700 transition-colors whitespace-nowrap shrink-0"
                >
                  <Router className="w-3.5 h-3.5" />
                  + MikroTik
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingCable(null);
                    setMeasureMode(false);
                    if (addingMode && pendingMapPickType === 'ODP') {
                      setAddingMode(false);
                    } else {
                      setPendingMapPickType('ODP');
                      setAddingMode(true);
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    addingMode && pendingMapPickType !== 'MC'
                      ? 'bg-slate-800 text-white'
                      : 'bg-sky-600 text-white hover:bg-sky-700'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  {addingMode && pendingMapPickType !== 'MC' ? 'Batal Klik Peta' : 'Titik OLT / ODC / ODP'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingCable(null);
                    setMeasureMode(false);
                    if (addingMode && pendingMapPickType === 'MC') {
                      setAddingMode(false);
                    } else {
                      setPendingMapPickType('MC');
                      setAddingMode(true);
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    addingMode && pendingMapPickType === 'MC'
                      ? 'bg-slate-800 text-white'
                      : 'bg-orange-600 text-white hover:bg-orange-700'
                  }`}
                >
                  <Cpu className="w-3.5 h-3.5" />
                  {addingMode && pendingMapPickType === 'MC' ? 'Batal Pilih MC' : 'Titik Media Converter'}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setAddingMode(false);
                setEditingCable(null);
                setMapViewMode('leaflet');
                setMeasureMode((v) => !v);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                measureMode
                  ? 'bg-indigo-600 text-white border-indigo-700'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Ruler className="w-3.5 h-3.5" />
              {measureMode ? 'Mode Ukur Aktif' : 'Ukur Jarak & dB'}
            </button>
            <button
              type="button"
              onClick={() =>
                setMapViewMode((prev) => (prev === 'leaflet' ? 'schematic' : 'leaflet'))
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              {mapViewMode === 'leaflet' ? 'Peta Skematik' : 'Peta Jalan & Satelit'}
            </button>
          </div>
        </div>

        {/* OLT -> PON Map Filter Row */}
        <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-600">
              <Filter className="w-3.5 h-3.5 text-slate-400" />
              Filter Jalur Peta:
            </span>
            <select
              value={mapFilterOltId}
              onChange={(e) => {
                setMapFilterOltId(e.target.value);
                setMapFilterPon('__ALL_PON__');
              }}
              className="px-2.5 py-1.5 border border-slate-200 rounded-md bg-white text-xs text-slate-800"
            >
              <option value="__ALL__">Semua OLT ({oltNodesForMapFilter.length})</option>
              {oltNodesForMapFilter.map((olt) => (
                <option key={olt.id} value={olt.id}>
                  [OLT] {olt.code} — {olt.name}
                </option>
              ))}
            </select>
            {mapFilterOltId !== '__ALL__' && (
              <select
                value={mapFilterPon}
                onChange={(e) => setMapFilterPon(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-md bg-white font-mono text-xs text-slate-800"
              >
                <option value="__ALL_PON__">Semua Port PON</option>
                {mapFilterPonOptions.map((pon) => (
                  <option key={pon} value={pon}>
                    {pon}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => setMapOnlyBackbone((v) => !v)}
              className={`px-2.5 py-1.5 rounded-md border font-medium transition-colors ${
                mapOnlyBackbone
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              Fokus Backbone &amp; MC Saja
            </button>
            {(mapFilterOltId !== '__ALL__' || mapOnlyBackbone) && (
              <button
                type="button"
                onClick={() => {
                  setMapFilterOltId('__ALL__');
                  setMapFilterPon('__ALL_PON__');
                  setMapOnlyBackbone(false);
                }}
                className="px-2.5 py-1.5 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-100"
              >
                Reset Filter
              </button>
            )}
          </div>
          {visibleNodeIdsForMap && (
            <span className="text-[11px] font-mono text-sky-700">
              Menampilkan {visibleNodeIdsForMap.size} node · {visibleCustomerIdsForMap?.size || 0} pelanggan terfilter
            </span>
          )}
        </div>
      </div>

      {/* Fokus Map Berdasarkan Koordinat */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-end gap-3">
          <form onSubmit={handleFocusSubmit} className="flex-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Latitude (atau tempel Lat, Lng)
              </label>
              <input
                type="text"
                value={latInput}
                onChange={(e) => handleLatInputChange(e.target.value)}
                placeholder="-6.2312"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Longitude</label>
              <input
                type="text"
                value={lngInput}
                onChange={(e) => {
                  setLngInput(e.target.value);
                  if (coordError) setCoordError('');
                }}
                placeholder="106.8535"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Level Zoom</label>
              <select
                value={focusZoomInput}
                onChange={(e) => setFocusZoomInput(Number(e.target.value))}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-xs text-slate-800"
              >
                <option value={15}>15 — Area / Kelurahan</option>
                <option value={17}>17 — Jalan / RT-RW</option>
                <option value={18}>18 — Dekat Tiang ODP</option>
                <option value={20}>20 — Detail Rumah</option>
              </select>
            </div>
            <div className="sm:col-span-2 flex flex-wrap items-center gap-2">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-sky-600 text-white text-xs font-medium rounded-lg hover:bg-sky-700 transition-colors whitespace-nowrap shrink-0"
              >
                <Crosshair className="w-3.5 h-3.5" />
                Fokus Koordinat
              </button>
              <button
                type="button"
                onClick={handleUseMyLocation}
                disabled={locatingGps}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-slate-700 text-xs font-medium rounded-lg hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <LocateFixed className="w-3.5 h-3.5 text-sky-600" />
                {locatingGps ? 'Mencari GPS...' : 'Lokasi Saya'}
              </button>
              <button
                type="button"
                onClick={handleFitAllPoints}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-slate-700 text-xs font-medium rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Maximize2 className="w-3.5 h-3.5 text-slate-500" />
                Semua Titik
              </button>
            </div>
          </form>

          <div className="xl:w-72 shrink-0">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Lompat Cepat ke Titik Terdaftar
            </label>
            <select
              value={quickJumpValue}
              onChange={(e) => handleQuickJump(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-xs text-slate-800"
            >
              <option value="">-- Pilih Server / Node / Pelanggan --</option>
              {nodes.length > 0 && (
                <optgroup label="Server MikroTik & Node (SERVER/OLT/ODC/ODP/MC/AP)">
                  {nodes.map((n) => (
                    <option key={n.id} value={`node:${n.id}`}>
                      [{n.type}] {n.code} — {n.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {customers.length > 0 && (
                <optgroup label="Pelanggan Terpasang (PPPoE &amp; Hotspot Bulanan)">
                  {customers.map((c) => (
                    <option key={c.id} value={`customer:${c.id}`}>
                      {c.customerCode} — {c.fullName}
                      {c.serviceType === 'hotspot_rumahan' ? ' [Hotspot Bulanan]' : ''}
                    </option>
                  ))}
                </optgroup>
              )}
              {salesLeads.filter((l) => l.stage !== 'batal' && l.stage !== 'aktif').length > 0 && (
                <optgroup label="Prospek Sales">
                  {salesLeads
                    .filter((l) => l.stage !== 'batal' && l.stage !== 'aktif')
                    .map((l) => (
                      <option key={l.id} value={`lead:${l.id}`}>
                        {l.prospectName} ({l.lat.toFixed(4)}, {l.lng.toFixed(4)})
                      </option>
                    ))}
                </optgroup>
              )}
            </select>
          </div>
        </div>

        {coordError && (
          <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {coordError}
          </div>
        )}
      </div>

      {/* Measure Distance & Fiber Loss Toolbar */}
      {measureMode && (
        <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="space-y-1 text-xs text-indigo-950">
            <div className="font-semibold flex items-center gap-1.5">
              <Ruler className="w-4 h-4 text-indigo-600" />
              Alat Ukur Jarak Tiang &amp; Estimasi Redaman Kabel
            </div>
            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums">
              <span>Titik ukur: <strong>{measurePoints.length}</strong></span>
              <span>Jarak datar: <strong>{measureStats.totalMeters} m</strong></span>
              <span>Rekomen order (+10% slack): <strong>{measureStats.recommendedMeters} m</strong></span>
              <span>Est. rugi fiber (0.35 dB/km): <strong>-{measureStats.estimatedLossDb} dB</strong></span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={measurePoints.length === 0}
              onClick={() => setMeasurePoints((prev) => prev.slice(0, -1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white border border-indigo-200 text-indigo-900 rounded-lg hover:bg-indigo-100 disabled:opacity-40"
            >
              <Undo2 className="w-3.5 h-3.5" />
              Undo Titik
            </button>
            <button
              type="button"
              disabled={measurePoints.length === 0}
              onClick={() => setMeasurePoints([])}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white border border-indigo-200 text-indigo-900 rounded-lg hover:bg-indigo-100 disabled:opacity-40"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>
            <button
              type="button"
              onClick={() => {
                setMeasureMode(false);
                setMeasurePoints([]);
              }}
              className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800"
            >
              Tutup Ukur
            </button>
          </div>
        </div>
      )}

      {/* Outage Simulation Impact Banner */}
      {activeOutageSim && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="space-y-1 text-xs text-red-950">
            <div className="font-semibold flex items-center gap-1.5">
              <ZapOff className="w-4 h-4 text-red-600" />
              Simulasi Gangguan / Putus Jalur: <span className="font-mono">{activeOutageSim.sourceLabel}</span>
            </div>
            <p className="text-red-800">
              Jika jalur/perangkat ini putus: <strong className="font-mono tabular-nums">{activeOutageSim.impactedNodes.length}</strong> node hilir terdampak &amp;{' '}
              <strong className="font-mono tabular-nums">{activeOutageSim.impactedCustomers.length}</strong> pelanggan offline.
              {activeOutageSim.impactedCustomers.length > 0 && (
                <span className="ml-1.5 text-[11px]">
                  ({activeOutageSim.impactedCustomers.slice(0, 5).map((c) => c.fullName).join(', ')}
                  {activeOutageSim.impactedCustomers.length > 5 ? ', ...' : ''})
                </span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveOutageSim(null)}
            className="px-3 py-1.5 text-xs font-medium bg-white border border-red-200 text-red-800 rounded-lg hover:bg-red-100 shrink-0"
          >
            Tutup Simulasi
          </button>
        </div>
      )}

      {/* Full Chain Trace Drawer */}
      {activeTrace && (
        <div className="bg-cyan-50/70 border border-cyan-200 rounded-xl p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-cyan-950 flex items-center gap-1.5">
                <GitBranch className="w-4 h-4 text-cyan-700" />
                Lacak Rantai End-to-End:
              </span>
              <span className="font-mono font-semibold text-cyan-900 bg-white border border-cyan-200 px-2 py-0.5 rounded">
                {activeTrace.targetLabel}
              </span>
              <span className="font-mono text-[11px] text-cyan-800 tabular-nums">
                Total Fiber: {activeTrace.totalFiberMeters} m · {activeTrace.totalClosures} JC
                {typeof activeTrace.finalRxDbm === 'number' ? ` · Est. RX: ${activeTrace.finalRxDbm} dBm` : ''}
              </span>
              {activeTrace.customerId && (() => {
                const cust = customers.find((c) => c.id === activeTrace.customerId);
                const acsDev =
                  deviceByCustomer[activeTrace.customerId] ||
                  (cust?.pppoeUser ? deviceByCustomer[`u:${cust.pppoeUser.toLowerCase()}`] : undefined);
                if (!acsDev) return null;
                return (
                  <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800">
                    ACS Live ONT: {acsDev.rxPowerDbm} dBm ({acsDev.status})
                  </span>
                );
              })()}
            </div>
            <button
              type="button"
              onClick={() => setActiveTrace(null)}
              className="px-3 py-1 text-xs font-medium bg-white border border-cyan-200 text-cyan-900 rounded-lg hover:bg-cyan-100 shrink-0 self-start sm:self-auto"
            >
              Tutup Lacak
            </button>
          </div>
          <div className="flex items-stretch gap-2 overflow-x-auto pb-1">
            {activeTrace.hops.map((hop, idx) => (
              <React.Fragment key={`${hop.kind}-${hop.id}`}>
                {idx > 0 && (
                  <div className="flex items-center text-cyan-600 font-bold text-xs shrink-0">──►</div>
                )}
                <div className="min-w-[180px] bg-white border border-cyan-200 rounded-lg p-2.5 text-[11px] space-y-1 shrink-0">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono font-semibold text-slate-900">{hop.code}</span>
                    <span className="text-[10px] font-semibold uppercase text-cyan-800">
                      {hop.nodeType || 'PLG'}
                    </span>
                  </div>
                  <div className="text-slate-600 truncate">{hop.name}</div>
                  {hop.portLabel && (
                    <div className="font-mono text-[10px] text-indigo-700">{hop.portLabel}</div>
                  )}
                  {(hop.lengthMeters > 0 || hop.cableCode || hop.cores) && (
                    <div className="text-[10px] font-mono text-slate-500 border-t border-slate-100 pt-1">
                      {hop.cableCode ? `${hop.cableCode} · ` : ''}
                      {hop.cores || ''}
                      {hop.tubeColor ? ` (${hop.tubeColor})` : ''} · {hop.lengthMeters + hop.slackMeters} m
                      {hop.closureCount > 0 ? ` · ${hop.closureCount} JC` : ''}
                    </div>
                  )}
                  <div className="font-mono text-[10px] font-semibold text-sky-800">
                    {hop.powerDbmLabel}
                  </div>
                </div>
              </React.Fragment>
            ))}
          </div>
        </div>
      )}

      {/* Interactive Cable Route Editor Toolbar */}
      {editingCable && editingCableMetrics && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-950">
                  <Route className="w-4 h-4 text-amber-700" />
                  Mode Edit Jalur Kabel Lapangan:
                </span>
                <span className="font-mono text-xs font-semibold bg-white border border-amber-300 text-amber-900 px-2 py-0.5 rounded">
                  {editingCable.label}
                </span>
              </div>
              <p className="text-xs text-amber-900">
                <strong>Klik di peta</strong> mengikuti jalan/tiang untuk menambah{' '}
                <strong>{editingCable.kind === 'node' && editingCable.toolMode === 'jc' ? 'Joint Closure (JC)' : 'belokan kabel'}</strong>, atau{' '}
                <strong>geser titik di garis</strong> untuk menyesuaikan rute. Panjang:{' '}
                <strong className="font-mono tabular-nums">{editingCableMetrics.lengthMeters} m</strong>
                {editingCableMetrics.slackMeters > 0 ? ` + ${editingCableMetrics.slackMeters} m slack` : ''} ({editingCableMetrics.waypointCount} titik
                {editingCableMetrics.closureCount > 0 ? ` · ${editingCableMetrics.closureCount} Joint Closure` : ''} · redaman{' '}
                <strong className="font-mono tabular-nums">-{editingCableMetrics.fiberLossDb} dB</strong>).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={editingCable.waypoints.length === 0}
                onClick={() =>
                  setEditingCable((prev) =>
                    prev
                      ? {
                          ...prev,
                          waypoints: prev.waypoints.slice(0, -1),
                          syncSeq: prev.syncSeq + 1,
                        }
                      : null
                  )
                }
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white border border-amber-300 text-amber-900 rounded-lg hover:bg-amber-100 disabled:opacity-40"
              >
                <Undo2 className="w-3.5 h-3.5" />
                Undo Titik
              </button>
              <button
                type="button"
                disabled={editingCable.waypoints.length === 0}
                onClick={() =>
                  setEditingCable((prev) =>
                    prev
                      ? {
                          ...prev,
                          waypoints: [],
                          syncSeq: prev.syncSeq + 1,
                        }
                      : null
                  )
                }
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white border border-amber-300 text-amber-900 rounded-lg hover:bg-amber-100 disabled:opacity-40"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Lurus
              </button>
              <button
                type="button"
                onClick={() => setEditingCable(null)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={savingCable}
                onClick={() => void handleSaveCableRoute()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-amber-600 text-white rounded-lg hover:bg-amber-700 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingCable ? 'Menyimpan...' : 'Simpan Jalur Kabel'}
              </button>
            </div>
          </div>

          {/* Quick Cable Spec Controls */}
          <div className="pt-2.5 border-t border-amber-200/90 grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
            <div>
              <label className="block text-[10px] font-semibold text-amber-900 mb-0.5">Kode Kabel</label>
              <input
                type="text"
                value={editingCable.meta.cableCode || ''}
                onChange={(e) =>
                  setEditingCable((prev) =>
                    prev ? { ...prev, meta: { ...prev.meta, cableCode: e.target.value } } : null
                  )
                }
                placeholder="Mis. BB-01 / DC-05"
                maxLength={24}
                className="w-full px-2 py-1 border border-amber-200 rounded bg-white font-mono text-[11px]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-amber-900 mb-0.5">Kapasitas Core</label>
              <select
                value={editingCable.meta.cores || '12 Core'}
                onChange={(e) =>
                  setEditingCable((prev) =>
                    prev ? { ...prev, meta: { ...prev.meta, cores: e.target.value } } : null
                  )
                }
                className="w-full px-2 py-1 border border-amber-200 rounded bg-white text-[11px]"
              >
                {CABLE_CORE_OPTIONS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-amber-900 mb-0.5">Warna Tube (TIA-598)</label>
              <select
                value={editingCable.meta.tubeColor || ''}
                onChange={(e) =>
                  setEditingCable((prev) =>
                    prev ? { ...prev, meta: { ...prev.meta, tubeColor: e.target.value } } : null
                  )
                }
                className="w-full px-2 py-1 border border-amber-200 rounded bg-white text-[11px]"
              >
                <option value="">Default</option>
                {TIA598_CORE_COLORS.map((c) => (
                  <option key={c.name} value={c.name}>
                    #{c.index} {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-amber-900 mb-0.5">Instalasi</label>
              <select
                value={editingCable.meta.installType || 'Udara'}
                onChange={(e) =>
                  setEditingCable((prev) =>
                    prev
                      ? { ...prev, meta: { ...prev.meta, installType: e.target.value as CableInstallType } }
                      : null
                  )
                }
                className="w-full px-2 py-1 border border-amber-200 rounded bg-white text-[11px]"
              >
                <option value="Udara">Udara (Tiang)</option>
                <option value="Tanam">Tanam (Duct/HDPE)</option>
                <option value="Indoor">Indoor / Rack</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-amber-900 mb-0.5">Slack / Cadangan (m)</label>
              <input
                type="number"
                min={0}
                max={200}
                value={editingCable.meta.slackMeters ?? 0}
                onChange={(e) =>
                  setEditingCable((prev) =>
                    prev
                      ? { ...prev, meta: { ...prev.meta, slackMeters: Math.max(0, Number(e.target.value) || 0) } }
                      : null
                  )
                }
                className="w-full px-2 py-1 border border-amber-200 rounded bg-white font-mono text-[11px] tabular-nums"
              />
            </div>
          </div>

          {editingCable.kind === 'node' && (
            <div className="pt-2.5 border-t border-amber-200/90 flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-amber-950">Mode Klik Peta:</span>
                <button
                  type="button"
                  onClick={() =>
                    setEditingCable((prev) => (prev ? { ...prev, toolMode: 'waypoint' } : null))
                  }
                  className={`px-2.5 py-1.5 rounded-lg border font-medium transition-colors ${
                    editingCable.toolMode === 'waypoint'
                      ? 'bg-amber-600 text-white border-amber-700'
                      : 'bg-white text-amber-900 border-amber-300 hover:bg-amber-100'
                  }`}
                >
                  Titik Belok Tiang
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setEditingCable((prev) => (prev ? { ...prev, toolMode: 'jc' } : null))
                  }
                  className={`px-2.5 py-1.5 rounded-lg border font-semibold transition-colors ${
                    editingCable.toolMode === 'jc'
                      ? 'bg-indigo-600 text-white border-indigo-700'
                      : 'bg-white text-indigo-800 border-indigo-200 hover:bg-indigo-50'
                  }`}
                >
                  + Pasang Joint Closure (JC)
                </button>

                {editingCable.toolMode === 'jc' && (
                  <div className="flex flex-wrap items-center gap-1.5 pl-1">
                    <input
                      type="text"
                      value={editingCable.nextClosureCode}
                      onChange={(e) =>
                        setEditingCable((prev) =>
                          prev ? { ...prev, nextClosureCode: e.target.value } : null
                        )
                      }
                      placeholder="Kode JC (mis. JC-1)"
                      maxLength={24}
                      className="w-28 px-2 py-1 border border-indigo-200 rounded bg-white font-mono text-[11px] text-slate-800"
                    />
                    <select
                      value={editingCable.nextClosureCores}
                      onChange={(e) =>
                        setEditingCable((prev) =>
                          prev ? { ...prev, nextClosureCores: e.target.value } : null
                        )
                      }
                      className="px-2 py-1 border border-indigo-200 rounded bg-white text-[11px] text-slate-800"
                    >
                      <option value="12 Core">12 Core</option>
                      <option value="24 Core">24 Core</option>
                      <option value="48 Core">48 Core</option>
                      <option value="96 Core">96 Core</option>
                    </select>
                  </div>
                )}
              </div>

              {editingCable.waypoints.some((w) => w.isClosure) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-indigo-900">JC Terpasang:</span>
                  {editingCable.waypoints.map((wp, idx) =>
                    wp.isClosure ? (
                      <span
                        key={`edit-jc-${idx}`}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-900 font-mono text-[11px]"
                      >
                        <strong>{wp.closureCode || `JC-${idx + 1}`}</strong>
                        {wp.closureCores ? <span className="text-indigo-600">({wp.closureCores})</span> : null}
                        <button
                          type="button"
                          title="Hapus Joint Closure ini"
                          onClick={() =>
                            setEditingCable((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    waypoints: prev.waypoints.filter((_, i) => i !== idx),
                                    syncSeq: prev.syncSeq + 1,
                                  }
                                : null
                            )
                          }
                          className="ml-0.5 text-indigo-500 hover:text-red-600"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ) : null
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Map Viewport */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden h-[660px] lg:h-[740px] w-full relative">
        {mapViewMode === 'leaflet' ? (
          <LeafletTopologyMap
            defaultCenter={mapCenter}
            focusSeq={focusCamera.seq}
            focusLat={focusCamera.lat}
            focusLng={focusCamera.lng}
            focusZoom={focusCamera.zoom}
            fitAllSeq={fitAllSeq}
            boundsNorth={allBounds.north}
            boundsSouth={allBounds.south}
            boundsEast={allBounds.east}
            boundsWest={allBounds.west}
            hasBounds={allBounds.hasBounds}
            nodes={nodes}
            customers={customers}
            salesLeads={salesLeads}
            nodeLookup={nodeLookup}
            routerLookup={routerLookup}
            nodeOpticsMap={nodeOpticsMap}
            customerOpticsMap={customerOpticsMap}
            childNodeCountByParent={childNodeCountByParent}
            customerCountByNode={customerCountByNode}
            showNodes={showNodes}
            showCustomers={showCustomers}
            showLeads={showLeads}
            showFibers={showFibers}
            showRadius={showRadius}
            visibleNodeIds={visibleNodeIdsForMap}
            visibleCustomerIds={visibleCustomerIdsForMap}
            highlightedNodeIds={highlightedNodeIdsSet}
            highlightedCustomerId={activeTrace?.customerId ?? null}
            impactedNodeIds={impactedNodeIdsSet}
            impactedCustomerIds={impactedCustomerIdsSet}
            measureMode={measureMode}
            measurePoints={measurePoints}
            focusedTarget={focusedTarget}
            selectedPin={selectedPin}
            selectedCable={selectedCable}
            editingCable={editingCable}
            addingMode={addingMode}
            isAdmin={isAdmin}
            confirmDeleteNodeId={confirmDeleteNodeId}
            deletingNodeId={deletingNodeId}
            confirmUnlinkCustomerId={confirmUnlinkCustomerId}
            onSelectPin={setSelectedPin}
            onSelectCable={setSelectedCable}
            onMapClickLatLng={(pt) => {
              if (measureMode) {
                setMeasurePoints((prev) => [...prev, pt]);
                return;
              }
              if (editingCable) {
                appendEditingCablePoint(pt);
                return;
              }
              if (addingMode) {
                openCreateNodeModal(pendingMapPickType, pt);
              }
            }}
            onSyncEditingWaypoints={(waypoints) => {
              setEditingCable((prev) => (prev ? { ...prev, waypoints } : null));
            }}
            onOpenEditNode={openEditNodeModal}
            onOpenCreateNode={openCreateNodeModal}
            onSpawnChildNode={handleSpawnChildNode}
            onQuickAttachCustomer={openQuickAttachCustomerModal}
            onTraceTarget={handleTraceTarget}
            onSimulateOutage={handleSimulateOutage}
            onDeleteNode={(n) => void handleDeleteNode(n)}
            onConfirmDeleteNode={setConfirmDeleteNodeId}
            onStartEditNodeCable={startEditingNodeCable}
            onStartEditCustomerCable={startEditingCustomerCable}
            onOpenEditCustomer={openEditCustomerModal}
            onUnlinkCustomer={(cid) => void handleUnlinkCustomer(cid)}
            onConfirmUnlinkCustomer={setConfirmUnlinkCustomerId}
            onClearFocusedTarget={() => setFocusedTarget(null)}
            onTriggerFocus={triggerFocus}
          />
        ) : (
          <SchematicTopologyMap
            nodes={nodes}
            customers={customers}
            salesLeads={salesLeads}
            nodeLookup={nodeLookup}
            routerLookup={routerLookup}
            nodeOpticsMap={nodeOpticsMap}
            customerOpticsMap={customerOpticsMap}
            childNodeCountByParent={childNodeCountByParent}
            customerCountByNode={customerCountByNode}
            showNodes={showNodes}
            showCustomers={showCustomers}
            showLeads={showLeads}
            showFibers={showFibers}
            showRadius={showRadius}
            visibleNodeIds={visibleNodeIdsForMap}
            visibleCustomerIds={visibleCustomerIdsForMap}
            highlightedNodeIds={highlightedNodeIdsSet}
            highlightedCustomerId={activeTrace?.customerId ?? null}
            impactedNodeIds={impactedNodeIdsSet}
            impactedCustomerIds={impactedCustomerIdsSet}
            focusedTarget={focusedTarget}
            selectedPin={selectedPin}
            selectedCable={selectedCable}
            editingCable={editingCable}
            addingMode={addingMode}
            pendingMapPickType={pendingMapPickType}
            isAdmin={isAdmin}
            confirmDeleteNodeId={confirmDeleteNodeId}
            deletingNodeId={deletingNodeId}
            confirmUnlinkCustomerId={confirmUnlinkCustomerId}
            onSelectPin={setSelectedPin}
            onSelectCable={setSelectedCable}
            onCanvasPickLatLng={(pt) => {
              if (editingCable) {
                appendEditingCablePoint(pt);
                return;
              }
              if (addingMode) {
                openCreateNodeModal(pendingMapPickType, pt);
              }
            }}
            onOpenEditNode={openEditNodeModal}
            onOpenCreateNode={openCreateNodeModal}
            onSpawnChildNode={handleSpawnChildNode}
            onQuickAttachCustomer={openQuickAttachCustomerModal}
            onTraceTarget={handleTraceTarget}
            onSimulateOutage={handleSimulateOutage}
            onDeleteNode={(n) => void handleDeleteNode(n)}
            onConfirmDeleteNode={setConfirmDeleteNodeId}
            onStartEditNodeCable={startEditingNodeCable}
            onStartEditCustomerCable={startEditingCustomerCable}
            onOpenEditCustomer={openEditCustomerModal}
            onUnlinkCustomer={(cid) => void handleUnlinkCustomer(cid)}
            onConfirmUnlinkCustomer={setConfirmUnlinkCustomerId}
            onClearFocusedTarget={() => setFocusedTarget(null)}
            onTriggerFocus={triggerFocus}
          />
        )}
      </div>

      {/* Legend Bar */}
      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 px-1">
        <span className="font-medium text-slate-700">Legenda:</span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-violet-600 inline-block" />
          Ungu = Server / Router MikroTik
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-slate-900 inline-block" />
          Hitam = OLT
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-sky-600 inline-block" />
          Biru = ODC / ODP / AP
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" />
          Hijau = Pelanggan Lunas
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block" />
          Kuning/Oranye = Edit Kabel / Belum Bayar
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-red-600 inline-block" />
          Merah = Terisolir / Offline
        </span>
      </div>

      {/* Pengaturan Topologi Jaringan */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-sky-600" />
            Topologi, Jalur Kabel &amp; Splitter
          </h3>
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openCreateNodeModal('SERVER')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-violet-600 text-white rounded-lg hover:bg-violet-700"
              >
                <Router className="w-3.5 h-3.5" />
                + Router MikroTik ke Map
              </button>
              <button
                type="button"
                onClick={() => openCreateNodeModal('MC')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-orange-600 text-white rounded-lg hover:bg-orange-700"
              >
                <Plus className="w-3.5 h-3.5" />
                + Media Converter (MC)
              </button>
              <button
                type="button"
                onClick={() => openCreateNodeModal('ODP')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800"
              >
                <Plus className="w-3.5 h-3.5" />
                + Node (OLT/ODC/ODP/AP)
              </button>
            </div>
          )}
        </div>

        {/* Summary Hierarchy Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          <div className="border border-violet-200 bg-violet-50/60 rounded-lg p-3">
            <div className="text-[11px] font-medium text-violet-700">1. Server / MikroTik</div>
            <div className="text-lg font-bold text-violet-950 tabular-nums mt-0.5">
              {summaryCounts.servers}
            </div>
            <div className="text-[11px] text-violet-700/80">
              {mikrotikRouters.length} router terdaftar
            </div>
          </div>
          <div className="border border-slate-200 bg-slate-50 rounded-lg p-3">
            <div className="text-[11px] font-medium text-slate-600">2. OLT Pusat</div>
            <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
              {summaryCounts.olts}
            </div>
            <div className="text-[11px] text-slate-500">Optical Line Terminal</div>
          </div>
          <div className="border border-sky-200 bg-sky-50/50 rounded-lg p-3">
            <div className="text-[11px] font-medium text-sky-800">3. ODC Kabinet</div>
            <div className="text-lg font-bold text-sky-950 tabular-nums mt-0.5">
              {summaryCounts.odcs}
            </div>
            <div className="text-[11px] text-sky-700">Distribusi Feeder</div>
          </div>
          <div className="border border-sky-200 bg-white rounded-lg p-3">
            <div className="text-[11px] font-medium text-slate-600">4. ODP, MC &amp; AP</div>
            <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
              {summaryCounts.odps + summaryCounts.mcs + summaryCounts.aps}
            </div>
            <div className="text-[11px] text-slate-500">
              {summaryCounts.odps} ODP · {summaryCounts.mcs} MC · {summaryCounts.aps} AP
            </div>
          </div>
          <div className="border border-emerald-200 bg-emerald-50/50 rounded-lg p-3 col-span-2 sm:col-span-1">
            <div className="text-[11px] font-medium text-emerald-800">5. Pelanggan</div>
            <div className="text-lg font-bold text-emerald-950 tabular-nums mt-0.5">
              {summaryCounts.linkedCust}/{customers.length}
            </div>
            <div className="text-[11px] text-emerald-700">
              {summaryCounts.unlinkedCust > 0
                ? `${summaryCounts.unlinkedCust} belum terhubung`
                : 'Semua terhubung ODP'}
            </div>
          </div>
        </div>

        {/* Sub-Tabs */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
          <button
            type="button"
            onClick={() => setTopologyTab('nodes')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors ${
              topologyTab === 'nodes'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Server className="w-3.5 h-3.5" />
            Node, Splitter &amp; Redaman ({nodes.length})
          </button>
          <button
            type="button"
            onClick={() => setTopologyTab('customers')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors ${
              topologyTab === 'customers'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Pelanggan, Dropcore &amp; Redaman ({customers.length})
          </button>
          <button
            type="button"
            onClick={() => setTopologyTab('tree')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors ${
              topologyTab === 'tree'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <GitBranch className="w-3.5 h-3.5" />
            Pohon Hierarki Lengkap
          </button>
          <button
            type="button"
            onClick={() => setTopologyTab('bom')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors ${
              topologyTab === 'bom'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Cable className="w-3.5 h-3.5" />
            Material &amp; Kabel (BOM)
          </button>
          <button
            type="button"
            onClick={() => setTopologyTab('audit')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors ${
              topologyTab === 'audit'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            Audit &amp; Simulasi Putus
          </button>
        </div>

        {/* Tab 1: Nodes, Splitters & Optical Estimate */}
        {topologyTab === 'nodes' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['ALL', 'SERVER', 'OLT', 'ODC', 'ODP', 'MC', 'AP'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setNodeTypeFilter(t)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    nodeTypeFilter === t
                      ? 'bg-sky-50 border-sky-300 text-sky-800'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {t === 'ALL' ? 'Semua Tipe' : t === 'SERVER' ? 'Server / MikroTik' : t}
                </button>
              ))}
            </div>

            {filteredNodes.length === 0 ? (
              <div className="text-center py-8 border border-dashed border-slate-200 rounded-lg text-xs text-slate-500">
                Belum ada node pada filter ini. Gunakan tombol &ldquo;+ Router MikroTik ke Map&rdquo; atau &ldquo;+ Node&rdquo; untuk menambahkan perangkat ke peta.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2.5 px-3 font-medium">Node & Perangkat</th>
                      <th className="py-2.5 px-3 font-medium">Uplink & Jalur Kabel</th>
                      <th className="py-2.5 px-3 font-medium">Splitter (PLC / Ratio)</th>
                      <th className="py-2.5 px-3 font-medium">Perkiraan Redaman</th>
                      <th className="py-2.5 px-3 font-medium">Port & Status</th>
                      <th className="py-2.5 px-3 font-medium text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredNodes.map((node) => {
                      const parent = node.parentNodeId ? nodeLookup[node.parentNodeId] : undefined;
                      const linkedRouter =
                        node.type === 'SERVER' && node.mikrotikRouterId
                          ? routerLookup[node.mikrotikRouterId]
                          : undefined;
                      const subNodes = childNodeCountByParent[node.id] || 0;
                      const subCusts = customerCountByNode[node.id] || 0;
                      const optics = nodeOpticsMap[node.id];
                      const sigGrade = optics ? getOpticalSignalGrade(optics.dropPortDbm) : null;
                      const waypoints = parseCableWaypoints(node.cableWaypoints);
                      const segMeters = parent
                        ? calculatePathLengthMeters(
                            { lat: parent.lat, lng: parent.lng },
                            waypoints,
                            { lat: node.lat, lng: node.lng }
                          )
                        : 0;

                      return (
                        <tr key={node.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`inline-block px-1.5 py-0.5 text-[10px] font-semibold rounded border ${getNodeBadgeClass(node.type)}`}
                              >
                                {node.type}
                              </span>
                              <span className="font-mono font-semibold text-slate-900">{node.code}</span>
                            </div>
                            <div className="text-slate-600 mt-0.5">{node.name}</div>
                            {linkedRouter && (
                              <div className="mt-0.5 text-[11px] font-mono text-violet-700">
                                Router: {linkedRouter.host}:{linkedRouter.apiPort} ({linkedRouter.status})
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            {parent ? (
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-1 font-mono text-slate-800">
                                  <span>
                                    [{parent.type}] {parent.code}
                                  </span>
                                  {node.uplinkPortLabel && (
                                    <span className="text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded px-1.5 py-0.5">
                                      {node.uplinkPortLabel}
                                    </span>
                                  )}
                                  {(parent.splitterMode === 'ratio' || parent.splitterMode === 'dual_ratio') && (
                                    <span className="text-[10px] bg-violet-50 text-violet-700 border border-violet-200 rounded px-1.5 py-0.5">
                                      {formatBranchBadge(parent, node.parentPortBranch)}
                                    </span>
                                  )}
                                </div>
                                {node.type !== 'SERVER' &&
                                  node.type !== 'OLT' &&
                                  optics?.oltSourceCode && (
                                    <div className="text-[11px] text-indigo-700 font-medium">
                                      Sumber OLT: <span className="font-mono">{optics.oltSourceCode}</span>
                                      {optics.oltSourcePort ? (
                                        <span className="ml-1 font-mono font-semibold bg-indigo-50 border border-indigo-200 rounded px-1">
                                          {optics.oltSourcePort}
                                        </span>
                                      ) : (
                                        <span className="ml-1 text-slate-400">(Port belum diisi)</span>
                                      )}
                                    </div>
                                  )}
                                <div className="text-[11px] text-slate-500 tabular-nums">
                                  Kabel: {segMeters} m ({waypoints.length} titik
                                  {countJointClosures(waypoints) > 0
                                    ? ` · ${countJointClosures(waypoints)} JC: ${waypoints
                                        .filter((w) => w.isClosure)
                                        .map((w, i) => w.closureCode || `JC-${i + 1}`)
                                        .join(', ')}`
                                    : ''}
                                  )
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-400">Root (Tanpa Uplink)</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            {node.type === 'SERVER' ? (
                              <span className="text-slate-400">—</span>
                            ) : node.type === 'OLT' ? (
                              <div className="space-y-1">
                                <div className="font-mono font-semibold text-slate-900">
                                  {node.capacityPorts || 8} PON · TX Default {typeof node.oltTxPowerDbm === 'number' && node.oltTxPowerDbm >= 0 ? '+' : ''}
                                  {typeof node.oltTxPowerDbm === 'number' ? node.oltTxPowerDbm : 7} dBm
                                </div>
                                {(() => {
                                  const ponChildren = nodes
                                    .filter((c) => c.parentNodeId === node.id)
                                    .sort((a, b) =>
                                      (a.uplinkPortLabel || 'ZZZ').localeCompare(
                                        b.uplinkPortLabel || 'ZZZ',
                                        undefined,
                                        { numeric: true }
                                      )
                                    );
                                  if (ponChildren.length === 0) {
                                    return (
                                      <div className="text-[11px] text-slate-500">
                                        Belum ada ODC/ODP terhubung ke port PON
                                      </div>
                                    );
                                  }
                                  return (
                                    <div className="flex flex-wrap gap-1">
                                      {ponChildren.map((ch) => {
                                        const ponDbm = getOltPonTxDbm(node, ch.uplinkPortLabel);
                                        return (
                                          <span
                                            key={ch.id}
                                            className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono bg-indigo-50 text-indigo-800 border border-indigo-200 rounded"
                                          >
                                            <strong>{ch.uplinkPortLabel || 'PON ?'}</strong>
                                            <span className="text-indigo-500">
                                              ({ponDbm >= 0 ? `+${ponDbm}` : ponDbm}dBm)
                                            </span>
                                            <span className="text-slate-400">→</span>
                                            <span>{ch.code}</span>
                                          </span>
                                        );
                                      })}
                                    </div>
                                  );
                                })()}
                              </div>
                            ) : (
                              <div className="space-y-0.5">
                                <div className="font-medium text-slate-800">
                                  {formatSplitterSummary(node)}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  Splice/Konektor: {typeof node.spliceCount === 'number' ? node.spliceCount : 2} titik
                                </div>
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            {node.type === 'SERVER' || !optics || !sigGrade ? (
                              <span className="text-slate-400">—</span>
                            ) : (
                              <div className="space-y-1">
                                <span
                                  className={`inline-block px-2 py-0.5 text-[11px] font-mono font-semibold rounded border ${sigGrade.badgeClass}`}
                                >
                                  Drop: {optics.dropPortDbm} dBm
                                </span>
                                <div className="text-[11px] text-slate-500 tabular-nums">
                                  Masuk: {optics.incomingDbm} dBm
                                  {node.splitterMode !== 'dual_ratio' && optics.thruPortDbm !== null
                                    ? ` · ${optics.branch1Label || 'Thru'}: ${optics.thruPortDbm} dBm`
                                    : ''}
                                </div>
                                {node.splitterMode === 'dual_ratio' &&
                                  optics.branch1Dbm !== null &&
                                  optics.branch2Dbm !== null && (
                                    <div className="flex flex-wrap gap-1 text-[10px] font-mono">
                                      <span className="px-1.5 py-0.5 rounded bg-violet-50 text-violet-800 border border-violet-200">
                                        {optics.branch1Label}: {optics.branch1Dbm} dBm
                                      </span>
                                      <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200">
                                        {optics.branch2Label}: {optics.branch2Dbm} dBm
                                      </span>
                                    </div>
                                  )}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums">
                            <div className="text-slate-700">
                              Port {node.usedPorts}/{node.capacityPorts} · {subNodes} node · {subCusts} plg
                            </div>
                            <span
                              className={`inline-block mt-0.5 px-2 py-0.5 text-[10px] font-medium rounded border ${
                                node.status === 'online'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : node.status === 'warning'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-red-50 text-red-700 border-red-200'
                              }`}
                            >
                              {node.status}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  triggerFocus(node.lat, node.lng, 18);
                                  setSelectedPin({ kind: 'node', item: node });
                                }}
                                className="px-2 py-1 text-[11px] font-medium text-sky-700 bg-sky-50 border border-sky-200 rounded hover:bg-sky-100"
                              >
                                Fokus
                              </button>
                              <button
                                type="button"
                                onClick={() => handleTraceTarget({ kind: 'node', nodeId: node.id })}
                                className="px-2 py-1 text-[11px] font-medium text-cyan-800 bg-cyan-50 border border-cyan-200 rounded hover:bg-cyan-100"
                              >
                                Lacak
                              </button>
                              {isAdmin && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditNodeModal(node)}
                                    className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-100"
                                  >
                                    Edit
                                  </button>
                                  {parent && (
                                    <button
                                      type="button"
                                      onClick={() => startEditingNodeCable(node)}
                                      className="px-2 py-1 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100"
                                    >
                                      Edit Kabel
                                    </button>
                                  )}
                                  {parent &&
                                    (confirmUnlinkNodeId === node.id ? (
                                      <button
                                        type="button"
                                        onClick={() => void handleUnlinkNodeParent(node)}
                                        className="px-2 py-1 text-[11px] font-medium text-white bg-amber-600 rounded hover:bg-amber-700"
                                      >
                                        Ya, Putus Uplink
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmUnlinkNodeId(node.id)}
                                        className="px-2 py-1 text-[11px] font-medium text-amber-800 bg-white border border-amber-200 rounded hover:bg-amber-50"
                                      >
                                        Putus Uplink
                                      </button>
                                    ))}
                                  {confirmDeleteNodeId === node.id ? (
                                    <button
                                      type="button"
                                      disabled={deletingNodeId === node.id}
                                      onClick={() => void handleDeleteNode(node)}
                                      className="px-2 py-1 text-[11px] font-medium text-white bg-red-600 rounded hover:bg-red-700 disabled:opacity-50"
                                    >
                                      Ya, Hapus
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteNodeId(node.id)}
                                      className="px-2 py-1 text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 rounded hover:bg-red-100"
                                    >
                                      Hapus
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Customer -> ODP Connections, Dropcore Path & Optical Estimate */}
        {topologyTab === 'customers' && (
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <input
                type="text"
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                placeholder="Cari pelanggan, kode PLG, user PPPoE, atau kode ODP..."
                className="sm:w-80 px-3 py-2 border border-slate-200 rounded-lg text-xs"
              />
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyUnlinkedCustomers}
                  onChange={(e) => setOnlyUnlinkedCustomers(e.target.checked)}
                  className="rounded border-slate-300 text-sky-600"
                />
                Hanya tampilkan yang belum terhubung ke ODP ({summaryCounts.unlinkedCust})
              </label>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3 font-medium">Pelanggan</th>
                    <th className="py-2.5 px-3 font-medium">Jalur Topologi</th>
                    <th className="py-2.5 px-3 font-medium">Kabel Dropcore</th>
                    <th className="py-2.5 px-3 font-medium">Est. Redaman ONT</th>
                    <th className="py-2.5 px-3 font-medium text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCustomers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-500">
                        Tidak ada data pelanggan yang cocok dengan pencarian.
                      </td>
                    </tr>
                  ) : (
                    filteredCustomers.map((cust) => {
                      const chain = cust.odpId ? buildChainLabels(cust.odpId, nodeLookup) : [];
                      const custOptics = customerOpticsMap[cust.id];
                      const custGrade =
                        custOptics && custOptics.linked
                          ? getOpticalSignalGrade(custOptics.estimatedRxDbm)
                          : null;
                      const dropWaypoints = parseCableWaypoints(cust.cableWaypoints);
                      const linkedPppoe =
                        pppoeByCustomer[cust.id] ||
                        (cust.pppoeUser ? pppoeByCustomer[`u:${cust.pppoeUser.toLowerCase()}`] : undefined);
                      const linkedDevice =
                        deviceByCustomer[cust.id] ||
                        (cust.pppoeUser ? deviceByCustomer[`u:${cust.pppoeUser.toLowerCase()}`] : undefined);

                      return (
                        <tr key={cust.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3">
                            <div className="font-mono font-semibold text-slate-900 flex flex-wrap items-center gap-1.5">
                              <span>
                                {cust.customerCode} — {cust.fullName}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 text-[10px] font-sans font-semibold rounded border ${
                                  cust.serviceType === 'hotspot_rumahan'
                                    ? 'bg-sky-50 text-sky-800 border-sky-200'
                                    : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                }`}
                              >
                                {cust.serviceType === 'hotspot_rumahan' ? 'Hotspot Bulanan' : 'PPPoE'}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {cust.serviceType === 'hotspot_rumahan'
                                ? `HS: ${cust.hotspotUsername || cust.pppoeUser}`
                                : cust.pppoeUser}{' '}
                              · {cust.rtRw}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1">
                              <span
                                className={`px-1.5 py-0.5 text-[10px] font-medium rounded border capitalize ${
                                  cust.billingStatus === 'lunas'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : cust.billingStatus === 'isolir'
                                    ? 'bg-red-50 text-red-700 border-red-200'
                                    : 'bg-amber-50 text-amber-800 border-amber-200'
                                }`}
                              >
                                Billing: {cust.billingStatus === 'belum_bayar' ? 'Belum Bayar' : cust.billingStatus}
                              </span>
                              {linkedPppoe && (
                                <span
                                  className={`px-1.5 py-0.5 text-[10px] font-medium rounded border ${
                                    linkedPppoe.status === 'aktif'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : linkedPppoe.status === 'isolir'
                                      ? 'bg-red-50 text-red-700 border-red-200'
                                      : 'bg-slate-100 text-slate-600 border-slate-200'
                                  }`}
                                >
                                  MikroTik:{' '}
                                  {linkedPppoe.status === 'aktif'
                                    ? 'Aktif (Online)'
                                    : linkedPppoe.status === 'isolir'
                                    ? 'Isolir'
                                    : 'Offline'}
                                </span>
                              )}
                              {linkedDevice && (
                                <span
                                  className={`px-1.5 py-0.5 text-[10px] font-mono font-medium rounded border ${
                                    linkedDevice.status === 'online'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : 'bg-red-50 text-red-700 border-red-200'
                                  }`}
                                >
                                  ONT: {linkedDevice.status === 'online' ? `${linkedDevice.rxPowerDbm} dBm` : linkedDevice.status.toUpperCase()}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            {chain.length > 0 ? (
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-1">
                                  {chain.map((step, idx) => (
                                    <React.Fragment key={step.id}>
                                      {idx > 0 && <span className="text-slate-400">→</span>}
                                      <span
                                        className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border ${getNodeBadgeClass(step.type)}`}
                                      >
                                        {step.code}
                                      </span>
                                    </React.Fragment>
                                  ))}
                                </div>
                                {custOptics && (
                                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                                    {cust.odpPortNumber && (
                                      <span className="font-mono font-semibold text-sky-800 bg-sky-50 border border-sky-200 rounded px-1.5 py-0.5 text-[10px]">
                                        Port #{cust.odpPortNumber}
                                      </span>
                                    )}
                                    {custOptics.oltSourceCode && (
                                      <span className="font-mono font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded px-1.5 py-0.5 text-[10px]">
                                        {custOptics.oltSourceCode}
                                        {custOptics.oltSourcePort ? ` · ${custOptics.oltSourcePort}` : ''}
                                      </span>
                                    )}
                                    <span>Splitter ODP: {custOptics.odpSplitterSummary}</span>
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="inline-block px-2 py-0.5 text-[11px] bg-amber-50 text-amber-800 border border-amber-200 rounded">
                                Belum Terhubung ke ODP/Node
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums">
                            {custOptics && custOptics.linked ? (
                              <div>
                                <div className="font-mono font-medium text-slate-900">
                                  {custOptics.dropLengthMeters} m dropcore
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {dropWaypoints.length} belokan · Total {custOptics.totalFiberMeters} m
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            {custOptics && custOptics.linked && custGrade ? (
                              <div className="space-y-0.5">
                                <span
                                  className={`inline-block px-2 py-0.5 text-[11px] font-mono font-semibold rounded border ${custGrade.badgeClass}`}
                                >
                                  {custOptics.estimatedRxDbm} dBm
                                </span>
                                <div className="text-[11px] text-slate-500">{custGrade.label}</div>
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  triggerFocus(cust.lat, cust.lng, 19);
                                  setSelectedPin({ kind: 'customer', item: cust });
                                }}
                                className="px-2 py-1 text-[11px] font-medium text-sky-700 bg-sky-50 border border-sky-200 rounded hover:bg-sky-100"
                              >
                                Fokus
                              </button>
                              {cust.odpId && nodeLookup[cust.odpId] && (
                                <button
                                  type="button"
                                  onClick={() => handleTraceTarget({ kind: 'customer', customer: cust })}
                                  className="px-2 py-1 text-[11px] font-medium text-cyan-800 bg-cyan-50 border border-cyan-200 rounded hover:bg-cyan-100"
                                >
                                  Lacak Rantai
                                </button>
                              )}
                              {onNavigate && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onNavigate(
                                        cust.serviceType === 'hotspot_rumahan' ? 'hotspot' : 'pppoe'
                                      )
                                    }
                                    className="px-2 py-1 text-[11px] font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded hover:bg-indigo-100"
                                  >
                                    {cust.serviceType === 'hotspot_rumahan' ? 'Hotspot' : 'PPPoE'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onNavigate('acs')}
                                    className="px-2 py-1 text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100"
                                  >
                                    ACS
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onNavigate(cust.billingStatus === 'lunas' ? 'tagihan' : 'kasir')}
                                    className="px-2 py-1 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100"
                                  >
                                    {cust.billingStatus === 'lunas' ? 'Tagihan' : 'Bayar'}
                                  </button>
                                </>
                              )}
                              {isAdmin && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditCustomerModal(cust)}
                                    className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-100"
                                  >
                                    Ubah ODP
                                  </button>
                                  {cust.odpId && nodeLookup[cust.odpId] && (
                                    <button
                                      type="button"
                                      onClick={() => startEditingCustomerCable(cust)}
                                      className="px-2 py-1 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100"
                                    >
                                      Edit Kabel
                                    </button>
                                  )}
                                  {cust.odpId &&
                                    (confirmUnlinkCustomerId === cust.id ? (
                                      <button
                                        type="button"
                                        onClick={() => void handleUnlinkCustomer(cust.id)}
                                        className="px-2 py-1 text-[11px] font-medium text-white bg-red-600 rounded hover:bg-red-700"
                                      >
                                        Ya, Putus
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmUnlinkCustomerId(cust.id)}
                                        className="px-2 py-1 text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 rounded hover:bg-red-100"
                                      >
                                        Putus Jalur
                                      </button>
                                    ))}
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 3: Hierarchy Tree View */}
        {topologyTab === 'tree' && (
          <div className="space-y-3">
            {rootNodesForTree.length === 0 ? (
              <div className="text-center py-8 border border-dashed border-slate-200 rounded-lg text-xs text-slate-500">
                Belum ada node topologi terdaftar.
              </div>
            ) : (
              <div>{rootNodesForTree.map((root) => renderTreeBranch(root, 0))}</div>
            )}

            {summaryCounts.unlinkedCust > 0 && (
              <div className="mt-4 pt-4 border-t border-slate-200 space-y-2">
                <div className="text-xs font-semibold text-amber-800">
                  Pelanggan Belum Terhubung ke ODP ({summaryCounts.unlinkedCust})
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {customers
                    .filter((c) => !c.odpId || !nodeLookup[c.odpId])
                    .map((c) => (
                      <div
                        key={c.id}
                        className="flex items-center justify-between gap-2 bg-amber-50/60 border border-amber-200 rounded-lg px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-mono font-semibold text-slate-900">
                            {c.customerCode}
                          </span>{' '}
                          — {c.fullName}
                        </div>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => openEditCustomerModal(c)}
                            className="px-2.5 py-1 bg-sky-600 text-white rounded text-[11px] font-medium hover:bg-sky-700"
                          >
                            Hubungkan ODP
                          </button>
                        )}
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab 4 & 5: BOM Material & Audit / Outage Simulator */}
        {(topologyTab === 'bom' || topologyTab === 'audit') && (
          <MapBomAuditPanel
            mode={topologyTab}
            nodes={nodes}
            customers={customers}
            mikrotikRouters={mikrotikRouters}
            devices={devices}
            activeOutageSim={activeOutageSim}
            onSimulateOutage={handleSimulateOutage}
            onClearOutageSim={() => setActiveOutageSim(null)}
            onFocusIssue={(issue) => {
              if (typeof issue.focusLat === 'number' && typeof issue.focusLng === 'number') {
                triggerFocus(issue.focusLat, issue.focusLng, 18, { label: issue.title });
              }
            }}
            onFixIssue={handleAuditFixIssue}
          />
        )}
      </div>

      {/* Modal Tambah / Edit Node, Router MikroTik & Splitter ODP */}
      {showNodeModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[94vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
              <h3 className="text-base font-semibold text-slate-900">
                {editingNodeId
                  ? 'Edit Node & Splitter'
                  : nodeType === 'SERVER'
                  ? 'Tambahkan Router MikroTik ke Map'
                  : 'Tambah Node Infrastruktur'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowNodeModal(false);
                  setEditingNodeId(null);
                  setConfirmDeleteNodeId(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveNode(e)} className="flex flex-col flex-1 min-h-0 text-sm">
              <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Tipe Node Topologi
                  </label>
                  <select
                    value={nodeType}
                    onChange={(e) => handleNodeTypeChange(e.target.value as NodeType)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-xs font-medium"
                  >
                    <option value="SERVER">{NODE_TYPE_LABELS.SERVER}</option>
                    <option value="OLT">{NODE_TYPE_LABELS.OLT}</option>
                    <option value="ODC">{NODE_TYPE_LABELS.ODC}</option>
                    <option value="ODP">{NODE_TYPE_LABELS.ODP}</option>
                    <option value="MC">{NODE_TYPE_LABELS.MC}</option>
                    <option value="AP">{NODE_TYPE_LABELS.AP}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Uplink / Terhubung Dari Node
                  </label>
                  <select
                    value={nodeParent}
                    onChange={(e) => handleNodeParentChange(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-xs"
                  >
                    <option value="">Tidak ada (Root / Putus Uplink)</option>
                    {filteredModalParentNodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        [{n.type}] {n.code} — {n.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Filter Cascading OLT -> Port PON -> Node Uplink (khusus ODP/ODC/MC) */}
              {(nodeType === 'ODP' || nodeType === 'ODC' || nodeType === 'MC') &&
                oltNodesForUplink.length > 0 && (
                  <div className="bg-sky-50/70 border border-sky-200 rounded-lg p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-sky-950">
                        Filter Jalur OLT &amp; PON untuk {nodeType}
                      </span>
                      <span className="text-[11px] text-sky-800">
                        Menampilkan {filteredModalParentNodes.length} node uplink sesuai jalur
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          1. Pilih OLT
                        </label>
                        <select
                          value={uplinkFilterOltId}
                          onChange={(e) => handleFilterOltChange(e.target.value)}
                          className="w-full px-2.5 py-1.5 border border-sky-200 rounded-lg bg-white text-xs font-medium"
                        >
                          <option value="__ALL__">-- Tampilkan Semua Node --</option>
                          {oltNodesForUplink.map((olt) => (
                            <option key={olt.id} value={olt.id}>
                              [OLT] {olt.code} — {olt.name}
                            </option>
                          ))}
                          <option value="__NO_OLT__">Tanpa OLT (Node Standalone)</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          2. Pilih Port PON
                        </label>
                        <select
                          value={uplinkFilterPon}
                          disabled={
                            uplinkFilterOltId === '__ALL__' || uplinkFilterOltId === '__NO_OLT__'
                          }
                          onChange={(e) => handleFilterPonChange(e.target.value)}
                          className="w-full px-2.5 py-1.5 border border-sky-200 rounded-lg bg-white text-xs font-mono disabled:bg-slate-100 disabled:text-slate-400"
                        >
                          <option value="__ALL_PON__">Semua Port PON</option>
                          {ponOptionsForModalOlt.map((opt) => (
                            <option key={opt.ponKey} value={opt.ponKey}>
                              {opt.ponKey}
                              {opt.count > 0
                                ? ` (${opt.count} node: ${opt.codes.slice(0, 3).join(', ')}${opt.codes.length > 3 ? '...' : ''})`
                                : ' (Kosong / Langsung OLT)'}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                )}

              {/* Port PON OLT / Info Sumber OLT */}
              {nodeParent && nodeLookup[nodeParent] && (() => {
                const parent = nodeLookup[nodeParent];
                const parentOptics = nodeOpticsMap[parent.id];
                if (parent.type === 'OLT') {
                  const maxPorts = Math.max(1, Math.min(64, parent.capacityPorts || 8));
                  const portUsers: Record<string, string[]> = {};
                  for (const n of nodes) {
                    if (n.parentNodeId === parent.id && n.id !== editingNodeId && n.uplinkPortLabel) {
                      const key = n.uplinkPortLabel.trim().toUpperCase();
                      portUsers[key] = [...(portUsers[key] || []), n.code];
                    }
                  }
                  const standardPorts = Array.from({ length: maxPorts }, (_, i) => `PON ${i + 1}`);
                  const isCustomPort =
                    nodeUplinkPort.trim() !== '' &&
                    !standardPorts.includes(nodeUplinkPort.trim().toUpperCase());
                  const activePonDbm = getOltPonTxDbm(parent, nodeUplinkPort.trim() || 'PON 1');

                  return (
                    <div className="bg-indigo-50/70 border border-indigo-200 rounded-lg p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="text-xs font-semibold text-indigo-950">
                          Terhubung ke Port PON Berapa di {parent.code}?
                        </label>
                        <span className="text-[11px] font-mono text-indigo-700">
                          {maxPorts} Port PON · Daya port terpilih: {activePonDbm >= 0 ? `+${activePonDbm}` : activePonDbm} dBm
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <select
                          value={isCustomPort ? '__custom__' : nodeUplinkPort.trim().toUpperCase()}
                          onChange={(e) => {
                            if (e.target.value === '__custom__') {
                              if (!isCustomPort) setNodeUplinkPort('PON 1/1');
                            } else {
                              setNodeUplinkPort(e.target.value);
                            }
                          }}
                          className="w-full px-3 py-2 border border-indigo-200 rounded-lg bg-white text-xs font-mono"
                        >
                          <option value="">-- Pilih Port PON OLT --</option>
                          {standardPorts.map((pLabel) => {
                            const usedBy = portUsers[pLabel];
                            const ponDbm = getOltPonTxDbm(parent, pLabel);
                            const dbmStr = ponDbm >= 0 ? `+${ponDbm}` : `${ponDbm}`;
                            return (
                              <option key={pLabel} value={pLabel}>
                                {pLabel} ({dbmStr} dBm)
                                {usedBy?.length ? ` — Terpakai: ${usedBy.join(', ')}` : ' — Kosong'}
                              </option>
                            );
                          })}
                          <option value="__custom__">Ketik Manual (contoh: Slot 1 / PON 4)</option>
                        </select>
                        <input
                          type="text"
                          value={nodeUplinkPort}
                          onChange={(e) => setNodeUplinkPort(e.target.value)}
                          placeholder="Contoh: PON 1 atau EPON 0/1"
                          maxLength={32}
                          className="w-full px-3 py-2 border border-indigo-200 rounded-lg bg-white text-xs font-mono"
                        />
                      </div>
                      <p className="text-[11px] text-indigo-800/80">
                        Redaman &amp; sumber{' '}
                        <strong>
                          {parent.code} · {nodeUplinkPort.trim() || 'PON ?'} ({activePonDbm >= 0 ? `+${activePonDbm}` : activePonDbm} dBm)
                        </strong>{' '}
                        akan otomatis diturunkan ke semua ODC, ODP, dan pelanggan di bawah node ini.
                      </p>
                    </div>
                  );
                }

                return (
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-[11px] text-slate-700">
                    <div>
                      {parentOptics?.oltSourceCode ? (
                        <span>
                          Sumber OLT terdeteksi otomatis:{' '}
                          <strong className="font-mono text-indigo-800">
                            {parentOptics.oltSourceCode}
                            {parentOptics.oltSourcePort ? ` · ${parentOptics.oltSourcePort}` : ' (Port OLT belum diset)'}
                          </strong>
                        </span>
                      ) : (
                        <span>Parent {parent.code} belum terhubung ke OLT.</span>
                      )}
                    </div>
                    <input
                      type="text"
                      value={nodeUplinkPort}
                      onChange={(e) => setNodeUplinkPort(e.target.value)}
                      placeholder={`Port di ${parent.code} (opsional)`}
                      maxLength={32}
                      className="w-48 px-2.5 py-1 border border-slate-200 rounded bg-white text-[11px] font-mono"
                    />
                  </div>
                );
              })()}

              <p className="text-[11px] text-slate-500">{UPLINK_HINTS[nodeType]}</p>

              {nodeType === 'SERVER' && (
                <div className="bg-violet-50/70 border border-violet-200 rounded-lg p-3 space-y-2">
                  <label className="block text-xs font-semibold text-violet-900">
                    Pilih Router MikroTik yang Sudah Didaftarkan
                  </label>
                  {mikrotikRouters.length === 0 ? (
                    <div className="text-xs text-violet-800">
                      Belum ada router di menu MikroTik. Anda tetap bisa membuat node SERVER manual atau mendaftarkan router terlebih dahulu di menu MikroTik.
                    </div>
                  ) : (
                    <select
                      value={nodeRouterId}
                      onChange={(e) => {
                        const val = e.target.value;
                        setNodeRouterId(val);
                        if (val && !editingNodeId) {
                          applyRouterPreset(val);
                        } else if (val && editingNodeId) {
                          const r = routerLookup[val];
                          if (r && (!nodeName.trim() || nodeName === 'Server Router MikroTik')) {
                            setNodeName(r.name);
                          }
                        }
                      }}
                      className="w-full px-3 py-2 border border-violet-200 rounded-lg bg-white text-xs"
                    >
                      <option value="">-- Server NOC Umum (Tanpa Link Router) --</option>
                      {mikrotikRouters.map((r) => {
                        const mappedNodeId = mappedRouterIds[r.id];
                        const alreadyOther = mappedNodeId && mappedNodeId !== editingNodeId;
                        return (
                          <option key={r.id} value={r.id}>
                            {r.name} ({r.host}:{r.apiPort} · {r.status})
                            {alreadyOther ? ' [Sudah ada di Map]' : ''}
                          </option>
                        );
                      })}
                    </select>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Kode Node</label>
                  <input
                    required
                    type="text"
                    value={nodeCode}
                    onChange={(e) => setNodeCode(e.target.value)}
                    placeholder={
                      nodeType === 'SERVER'
                        ? 'SRV-CCR-01'
                        : nodeType === 'MC'
                        ? 'MC-RT05-01'
                        : 'ODP-RT05-03'
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Area / RW</label>
                  <input
                    type="text"
                    value={nodeArea}
                    onChange={(e) => setNodeArea(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={nodeStatus}
                    onChange={(e) => setNodeStatus(e.target.value as NodeStatus)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-xs"
                  >
                    <option value="online">Online</option>
                    <option value="warning">Warning (Gangguan Ringan)</option>
                    <option value="offline">Offline</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nama Node / Lokasi
                </label>
                <input
                  required
                  type="text"
                  value={nodeName}
                  onChange={(e) => setNodeName(e.target.value)}
                  placeholder={
                    nodeType === 'MC'
                      ? 'Media Converter HTB Rumah Budi'
                      : 'Tiang ODP Gang Anggrek'
                  }
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs"
                />
              </div>

              {/* Pengaturan Splitter & Redaman Optik */}
              {nodeType !== 'SERVER' && (
                <div className="bg-sky-50/60 border border-sky-200 rounded-lg p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-sky-950 flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-sky-600" />
                      Konfigurasi Splitter & Anggaran Redaman (Link Budget)
                    </span>
                  </div>

                  {nodeType === 'OLT' && (() => {
                    const ponCount = Math.max(1, Math.min(32, Math.round(Number(nodeCapacity) || 8)));
                    const ponPorts = Array.from({ length: ponCount }, (_, idx) => `PON ${idx + 1}`);
                    const attachedByPon: Record<string, string[]> = {};
                    if (editingNodeId) {
                      for (const child of nodes) {
                        if (child.parentNodeId === editingNodeId && child.uplinkPortLabel) {
                          const k = child.uplinkPortLabel.trim().toUpperCase();
                          attachedByPon[k] = [...(attachedByPon[k] || []), child.code];
                        }
                      }
                    }
                    return (
                      <div className="space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Jumlah Port PON OLT
                            </label>
                            <div className="flex items-center gap-1.5">
                              {[2, 4, 8, 16, 32].map((cnt) => (
                                <button
                                  key={cnt}
                                  type="button"
                                  onClick={() => setNodeCapacity(cnt)}
                                  className={`px-2 py-1.5 text-[11px] font-mono font-semibold rounded-md border transition-colors ${
                                    Number(nodeCapacity) === cnt
                                      ? 'bg-indigo-600 text-white border-indigo-600'
                                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                                  }`}
                                >
                                  {cnt}
                                </button>
                              ))}
                              <input
                                type="number"
                                min={1}
                                max={64}
                                value={nodeCapacity}
                                onChange={(e) =>
                                  setNodeCapacity(Math.max(1, Math.min(64, Number(e.target.value) || 1)))
                                }
                                className="w-16 px-2 py-1.5 border border-slate-200 rounded-md bg-white font-mono text-xs text-center"
                              />
                            </div>
                          </div>

                          <div>
                            <div className="flex items-center justify-between mb-1">
                              <label className="block text-[11px] font-semibold text-slate-700">
                                Redaman / Daya TX Default SFP OLT (dBm)
                              </label>
                              <button
                                type="button"
                                onClick={() => setNodeOltPonPowers({})}
                                className="text-[10px] font-medium text-sky-700 hover:underline"
                              >
                                Samakan Semua PON
                              </button>
                            </div>
                            <input
                              type="number"
                              step="0.5"
                              min={-10}
                              max={20}
                              value={nodeOltTxDbm}
                              onChange={(e) => setNodeOltTxDbm(Number(e.target.value))}
                              className="w-full px-3 py-1.5 border border-slate-200 rounded-lg bg-white font-mono text-xs"
                            />
                            <div className="text-[10px] text-slate-500 mt-0.5">
                              SFP B+ (+4 dBm), C+ (+7 dBm), C++ (+9 dBm)
                            </div>
                          </div>
                        </div>

                        <div className="bg-white border border-sky-200/80 rounded-lg p-2.5 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-semibold text-slate-800">
                              Redaman / Daya TX per Port PON ({ponCount} port — otomatis hitung link budget ODP)
                            </span>
                            <span className="text-[10px] text-slate-500">Satuan dBm</span>
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-h-40 overflow-y-auto pr-1">
                            {ponPorts.map((pLabel) => {
                              const currentVal =
                                typeof nodeOltPonPowers[pLabel] === 'number'
                                  ? nodeOltPonPowers[pLabel]
                                  : nodeOltTxDbm;
                              const attached = attachedByPon[pLabel];
                              return (
                                <div
                                  key={pLabel}
                                  className="p-2 bg-slate-50 border border-slate-200 rounded-md space-y-1"
                                >
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="font-mono text-[11px] font-semibold text-indigo-900">
                                      {pLabel}
                                    </span>
                                    {attached?.length ? (
                                      <span
                                        title={`Terhubung ke: ${attached.join(', ')}`}
                                        className="text-[9px] font-mono text-emerald-700 bg-emerald-50 px-1 rounded truncate max-w-[68px]"
                                      >
                                        {attached[0]}
                                      </span>
                                    ) : (
                                      <span className="text-[9px] text-slate-400">Kosong</span>
                                    )}
                                  </div>
                                  <input
                                    type="number"
                                    step="0.5"
                                    min={-10}
                                    max={20}
                                    value={currentVal}
                                    onChange={(e) => {
                                      const v = Number(e.target.value);
                                      if (!Number.isFinite(v)) return;
                                      setNodeOltPonPowers((prev) => ({
                                        ...prev,
                                        [pLabel]: Number(Math.max(-10, Math.min(20, v)).toFixed(2)),
                                      }));
                                    }}
                                    className="w-full px-2 py-1 text-xs font-mono border border-slate-200 rounded bg-white"
                                  />
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {nodeParent &&
                    (nodeLookup[nodeParent]?.splitterMode === 'ratio' ||
                      nodeLookup[nodeParent]?.splitterMode === 'dual_ratio') && (() => {
                      const p = nodeLookup[nodeParent];
                      if (p.splitterMode === 'dual_ratio') {
                        const d1 = p.branch1Label || 'Jalur 1';
                        const d2 = p.branch2Label || 'Jalur 2';
                        return (
                          <div className="bg-violet-50/70 border border-violet-200 rounded-lg p-2.5">
                            <label className="block text-[11px] font-semibold text-violet-950 mb-1">
                              Ambil Cabang dari Parent 2× Ratio ({p.code}: {p.splitterSpec || '50:50'} + {p.secondaryRatioSpec || '20:80'})
                            </label>
                            <select
                              value={nodeParentBranch}
                              onChange={(e) => setNodeParentBranch(e.target.value as PortBranchType)}
                              className="w-full px-3 py-2 border border-violet-200 rounded-lg bg-white text-xs"
                            >
                              <option value="ratio1_tap">
                                Splitter Ratio #1 ({p.splitterSpec || '50:50'}) Tap — {d1}
                              </option>
                              <option value="ratio2_thru">
                                Splitter Ratio #2 ({p.secondaryRatioSpec || '20:80'}) Thru — {d2}
                              </option>
                              <option value="ratio2_tap">
                                Splitter Ratio #2 ({p.secondaryRatioSpec || '20:80'}) Tap — Drop Lokal
                              </option>
                              <option value="ratio1_thru">
                                Splitter Ratio #1 ({p.splitterSpec || '50:50'}) Thru (Langsung)
                              </option>
                            </select>
                          </div>
                        );
                      }
                      return (
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            Cabang Output dari Parent ({p.code} · Ratio {p.splitterSpec})
                          </label>
                          <select
                            value={nodeParentBranch}
                            onChange={(e) => setNodeParentBranch(e.target.value as PortBranchType)}
                            className="w-full px-3 py-2 border border-sky-200 rounded-lg bg-white text-xs"
                          >
                            <option value="thru">
                              Jalur Lanjut / Thru{p.branch1Label ? ` (${p.branch1Label})` : ''} (Persentase Besar — Estafet ke ODP/ODC Berikutnya)
                            </option>
                            <option value="tap">
                              Jalur Tap / Drop (Persentase Kecil — Percabangan Lokal)
                            </option>
                          </select>
                        </div>
                      );
                    })()}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Jenis Splitter di Node Ini
                      </label>
                      <select
                        value={nodeSplitterMode}
                        onChange={(e) => handleSplitterModeChange(e.target.value as SplitterMode)}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-xs"
                      >
                        <option value="none">Tanpa Splitter (Direct / Patch)</option>
                        <option value="plc">Pasif Splitter (PLC Equal Split)</option>
                        <option value="ratio">1× Splitter Ratio (FBT Asimetris / Estafet)</option>
                        <option value="dual_ratio">2× Splitter Ratio (Bagi 2 Arah, misal Utara &amp; Barat)</option>
                      </select>
                    </div>

                    {nodeSplitterMode === 'plc' && (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Kapasitas Pasif Splitter (PLC)
                        </label>
                        <select
                          value={nodeSplitterSpec}
                          onChange={(e) => setNodeSplitterSpec(e.target.value)}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-xs"
                        >
                          {PLC_SPLITTERS.map((s) => (
                            <option key={s.code} value={s.code}>
                              {s.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {nodeSplitterMode === 'ratio' && (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Pilih Splitter Ratio (Tap : Thru)
                        </label>
                        <select
                          value={nodeSplitterSpec}
                          onChange={(e) => setNodeSplitterSpec(e.target.value)}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-xs"
                        >
                          {RATIO_SPLITTERS.map((s) => (
                            <option key={s.code} value={s.code}>
                              {s.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {nodeSplitterMode === 'dual_ratio' && (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Pasif PLC Drop Lokal (Opsional untuk Pelanggan ODP Ini)
                        </label>
                        <select
                          value={nodeSecondaryPlc}
                          onChange={(e) => setNodeSecondaryPlc(e.target.value)}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-xs"
                        >
                          <option value="none">Tidak ada (Langsung dari Tap Ratio #2)</option>
                          {PLC_SPLITTERS.slice(0, 4).map((s) => (
                            <option key={s.code} value={s.code}>
                              {s.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  {nodeSplitterMode === 'dual_ratio' && (
                    <div className="bg-white border border-violet-200 rounded-lg p-3 space-y-2.5">
                      <div className="text-[11px] font-semibold text-violet-900">
                        Konfigurasi 2 Splitter Ratio dalam 1 ODP (Pembagian 2 Arah Jalur)
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            Splitter Ratio #1 (Cabang Jalur 1)
                          </label>
                          <select
                            value={nodeSplitterSpec}
                            onChange={(e) => setNodeSplitterSpec(e.target.value)}
                            className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white text-xs"
                          >
                            {RATIO_SPLITTERS.map((s) => (
                              <option key={s.code} value={s.code}>
                                {s.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            Arah / Nama Jalur #1
                          </label>
                          <input
                            type="text"
                            value={nodeBranch1Label}
                            onChange={(e) => setNodeBranch1Label(e.target.value)}
                            placeholder="Contoh: Ke Utara"
                            maxLength={48}
                            className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white text-xs"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            Splitter Ratio #2 (Cabang Jalur 2)
                          </label>
                          <select
                            value={nodeSecondaryRatio}
                            onChange={(e) => setNodeSecondaryRatio(e.target.value)}
                            className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white text-xs"
                          >
                            {RATIO_SPLITTERS.map((s) => (
                              <option key={s.code} value={s.code}>
                                {s.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            Arah / Nama Jalur #2
                          </label>
                          <input
                            type="text"
                            value={nodeBranch2Label}
                            onChange={(e) => setNodeBranch2Label(e.target.value)}
                            placeholder="Contoh: Ke Barat"
                            maxLength={48}
                            className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white text-xs"
                          />
                        </div>
                      </div>
                      <p className="text-[10px] text-slate-500">
                        Skema internal: Feeder masuk ke Ratio #1 → Tap keluar ke <strong>{nodeBranch1Label || 'Jalur 1'}</strong>, Thru masuk ke Ratio #2 → Thru keluar ke <strong>{nodeBranch2Label || 'Jalur 2'}</strong> &amp; Tap untuk drop lokal/PLC.
                      </p>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {nodeSplitterMode === 'ratio' && (
                      <>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            Pasif PLC Lanjutan di Cabang Tap (Opsional)
                          </label>
                          <select
                            value={nodeSecondaryPlc}
                            onChange={(e) => setNodeSecondaryPlc(e.target.value)}
                            className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-xs"
                          >
                            <option value="none">Tidak ada (Langsung dari Tap)</option>
                            {PLC_SPLITTERS.slice(0, 4).map((s) => (
                              <option key={s.code} value={s.code}>
                                {s.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            Label Arah Jalur Lanjut / Thru (Opsional)
                          </label>
                          <input
                            type="text"
                            value={nodeBranch1Label}
                            onChange={(e) => setNodeBranch1Label(e.target.value)}
                            placeholder="Contoh: Ke Utara"
                            maxLength={48}
                            className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-xs"
                          />
                        </div>
                      </>
                    )}

                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Jumlah Sambungan / Konektor Uplink (~0.25 dB/ttk)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={20}
                        value={nodeSpliceCount}
                        onChange={(e) => setNodeSpliceCount(Number(e.target.value))}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white tabular-nums text-xs"
                      />
                    </div>
                  </div>

                  {modalOpticalPreview && (() => {
                    const grade = getOpticalSignalGrade(modalOpticalPreview.dropPortDbm);
                    return (
                      <div className="bg-white border border-sky-200 rounded-lg p-2.5 text-[11px] space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-800">
                            Perkiraan Redaman Optik (
                            {modalOpticalPreview.oltSourceCode
                              ? `${modalOpticalPreview.oltSourceCode}${
                                  modalOpticalPreview.oltSourcePort
                                    ? ` · ${modalOpticalPreview.oltSourcePort}`
                                    : ''
                                } `
                              : 'OLT '}
                            +{modalOpticalPreview.oltTxPowerDbm} dBm):
                          </span>
                          <span className={`px-2 py-0.5 font-semibold rounded border ${grade.badgeClass}`}>
                            {grade.label}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono text-slate-700 pt-0.5">
                          <div>Masuk Node: {modalOpticalPreview.incomingDbm} dBm</div>
                          <div className="font-semibold text-sky-900">
                            Drop Lokal: {modalOpticalPreview.dropPortDbm} dBm
                          </div>
                          {nodeSplitterMode === 'dual_ratio' ? (
                            <div>Jarak Fiber: {modalOpticalPreview.totalFiberMeters} m</div>
                          ) : modalOpticalPreview.thruPortDbm !== null ? (
                            <div className="font-semibold text-violet-800">
                              {modalOpticalPreview.branch1Label || 'Lanjut Thru'}: {modalOpticalPreview.thruPortDbm} dBm
                            </div>
                          ) : (
                            <div>Jarak Fiber: {modalOpticalPreview.totalFiberMeters} m</div>
                          )}
                        </div>
                        {nodeSplitterMode === 'dual_ratio' &&
                          modalOpticalPreview.branch1Dbm !== null &&
                          modalOpticalPreview.branch2Dbm !== null && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-slate-100 font-mono">
                              <div className="px-2 py-1 rounded bg-violet-50 border border-violet-200 text-violet-900 font-semibold">
                                Ratio #1 ({modalOpticalPreview.branch1Label}): {modalOpticalPreview.branch1Dbm} dBm
                              </div>
                              <div className="px-2 py-1 rounded bg-sky-50 border border-sky-200 text-sky-900 font-semibold">
                                Ratio #2 ({modalOpticalPreview.branch2Label}): {modalOpticalPreview.branch2Dbm} dBm
                              </div>
                            </div>
                          )}
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Spesifikasi Media Converter (MC / HTB P2P) */}
              {nodeType === 'MC' && (
                <div className="bg-orange-50/70 border border-orange-200 rounded-lg p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-orange-950 flex items-center gap-1.5">
                      <Cpu className="w-3.5 h-3.5 text-orange-600" />
                      Spesifikasi Media Converter (HTB / FO P2P)
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Tipe / Model Media Converter
                      </label>
                      <select
                        value={nodeCableMeta.mcModel || MC_MODEL_OPTIONS[0]}
                        onChange={(e) =>
                          setNodeCableMeta((prev) => ({ ...prev, mcModel: e.target.value }))
                        }
                        className="w-full px-3 py-2 border border-orange-200 rounded-lg bg-white text-xs"
                      >
                        {MC_MODEL_OPTIONS.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Panjang Gelombang (BiDi / Dual Core)
                      </label>
                      <select
                        value={nodeCableMeta.mcWavelength || MC_WAVELENGTH_OPTIONS[0]}
                        onChange={(e) =>
                          setNodeCableMeta((prev) => ({ ...prev, mcWavelength: e.target.value }))
                        }
                        className="w-full px-3 py-2 border border-orange-200 rounded-lg bg-white text-xs"
                      >
                        {MC_WAVELENGTH_OPTIONS.map((w) => (
                          <option key={w} value={w}>
                            {w}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Daya TX Optik MC (dBm)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min={-15}
                        max={10}
                        value={nodeCableMeta.mcTxDbm ?? -3.0}
                        onChange={(e) =>
                          setNodeCableMeta((prev) => ({
                            ...prev,
                            mcTxDbm: Number(e.target.value),
                          }))
                        }
                        className="w-full px-3 py-2 border border-orange-200 rounded-lg bg-white font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Sumber Listrik / Lokasi Adaptor
                      </label>
                      <input
                        type="text"
                        value={nodeCableMeta.mcPowerSource || ''}
                        onChange={(e) =>
                          setNodeCableMeta((prev) => ({
                            ...prev,
                            mcPowerSource: e.target.value,
                          }))
                        }
                        placeholder="Listrik Pelanggan / PoE Splitter"
                        maxLength={48}
                        className="w-full px-3 py-2 border border-orange-200 rounded-lg bg-white text-xs"
                      />
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 text-[11px] text-orange-950 cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={Boolean(nodeCableMeta.mcRegenerate)}
                      onChange={(e) =>
                        setNodeCableMeta((prev) => ({
                          ...prev,
                          mcRegenerate: e.target.checked,
                        }))
                      }
                      className="rounded border-orange-300 text-orange-600"
                    />
                    Aktif Regenerasi Sinyal (Point-to-Point dari MikroTik / Estafet MC Aktif)
                  </label>
                </div>
              )}

              {/* Spesifikasi Kabel Backbone / Feeder / Uplink */}
              {(nodeParent || nodeType === 'MC') && nodeType !== 'SERVER' && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                      <Cable className="w-3.5 h-3.5 text-slate-600" />
                      Spesifikasi Kabel Backbone / Uplink
                    </span>
                    {nodeCableMeta.tubeColor && (
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700">
                        <span
                          className="w-3 h-3 rounded-full border border-slate-300 inline-block"
                          style={{ backgroundColor: getCoreColorHex(nodeCableMeta.tubeColor) }}
                        />
                        Tube {nodeCableMeta.tubeColor}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Peran Segmen Kabel
                      </label>
                      <select
                        value={nodeCableMeta.role || 'backbone'}
                        onChange={(e) =>
                          setNodeCableMeta((prev) => ({
                            ...prev,
                            role: e.target.value as CableRole,
                          }))
                        }
                        className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white text-xs"
                      >
                        {(Object.keys(CABLE_ROLE_LABELS) as CableRole[]).map((r) => (
                          <option key={r} value={r}>
                            {CABLE_ROLE_LABELS[r]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Kode / Label Kabel
                      </label>
                      <input
                        type="text"
                        value={nodeCableMeta.cableCode || ''}
                        onChange={(e) =>
                          setNodeCableMeta((prev) => ({ ...prev, cableCode: e.target.value }))
                        }
                        placeholder="BB-01 / FDR-PON1"
                        maxLength={24}
                        className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Kapasitas Core
                      </label>
                      <select
                        value={nodeCableMeta.cores || '12 Core'}
                        onChange={(e) =>
                          setNodeCableMeta((prev) => ({ ...prev, cores: e.target.value }))
                        }
                        className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white text-xs"
                      >
                        {CABLE_CORE_OPTIONS.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Warna Tube / Core (TIA-598)
                      </label>
                      <select
                        value={nodeCableMeta.tubeColor || ''}
                        onChange={(e) =>
                          setNodeCableMeta((prev) => ({ ...prev, tubeColor: e.target.value }))
                        }
                        className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white text-xs"
                      >
                        <option value="">Default</option>
                        {TIA598_CORE_COLORS.map((c) => (
                          <option key={c.name} value={c.name}>
                            #{c.index} {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Metode Instalasi
                      </label>
                      <select
                        value={nodeCableMeta.installType || 'Udara'}
                        onChange={(e) =>
                          setNodeCableMeta((prev) => ({
                            ...prev,
                            installType: e.target.value as CableInstallType,
                          }))
                        }
                        className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white text-xs"
                      >
                        <option value="Udara">Udara (Gantung Tiang)</option>
                        <option value="Tanam">Tanam (HDPE / Duct)</option>
                        <option value="Indoor">Indoor / Dalam Rak</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Slack / Cadangan Gulung (m)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={300}
                        value={nodeCableMeta.slackMeters ?? 15}
                        onChange={(e) =>
                          setNodeCableMeta((prev) => ({
                            ...prev,
                            slackMeters: Math.max(0, Number(e.target.value) || 0),
                          }))
                        }
                        className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white font-mono text-xs tabular-nums"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Port Max</label>
                  <input
                    type="number"
                    min={0}
                    max={1024}
                    value={nodeCapacity}
                    onChange={(e) => setNodeCapacity(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg tabular-nums text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Terpakai</label>
                  <input
                    type="number"
                    min={0}
                    max={1024}
                    value={nodeUsedPorts}
                    onChange={(e) => setNodeUsedPorts(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg tabular-nums text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Radius (m)</label>
                  <input
                    type="number"
                    min={0}
                    max={50000}
                    value={nodeRadius}
                    onChange={(e) => setNodeRadius(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg tabular-nums text-xs"
                  />
                </div>
                <div className="flex items-end">
                  {editingNodeId && nodeParent && nodeLookup[nodeParent] && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = nodeLookup[editingNodeId];
                        if (target) {
                          setShowNodeModal(false);
                          startEditingNodeCable(target);
                        }
                      }}
                      className="w-full inline-flex items-center justify-center gap-1 px-2.5 py-2 text-[11px] font-medium bg-amber-50 text-amber-800 border border-amber-200 rounded-lg hover:bg-amber-100"
                    >
                      <Route className="w-3.5 h-3.5" />
                      Edit Kabel
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 items-end">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Latitude</label>
                  <input
                    type="number"
                    step="0.000001"
                    value={nodeLat}
                    onChange={(e) => setNodeLat(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Longitude</label>
                  <input
                    type="number"
                    step="0.000001"
                    value={nodeLng}
                    onChange={(e) => setNodeLng(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!editingNodeId && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowNodeModal(false);
                      setPendingMapPickType(nodeType);
                      setAddingMode(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-sky-700 bg-sky-50 border border-sky-200 rounded-lg hover:bg-sky-100"
                  >
                    <MapPin className="w-3 h-3" />
                    Klik Lokasi di Peta
                  </button>
                )}
                {focusedTarget && (
                  <button
                    type="button"
                    onClick={() => {
                      setNodeLat(Number(focusedTarget.lat.toFixed(6)));
                      setNodeLng(Number(focusedTarget.lng.toFixed(6)));
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-violet-700 bg-violet-50 border border-violet-200 rounded-lg hover:bg-violet-100"
                  >
                    <Crosshair className="w-3 h-3" />
                    Gunakan Titik Fokus ({focusedTarget.lat.toFixed(4)}, {focusedTarget.lng.toFixed(4)})
                  </button>
                )}
              </div>

              {nodeModalError && (
                <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {nodeModalError}
                </div>
              )}
              </div>

              <div className="px-5 py-3.5 bg-slate-50/70 border-t border-slate-200 shrink-0 flex flex-wrap items-center justify-between gap-2">
                <div>
                  {editingNodeId && (
                    confirmDeleteNodeId === editingNodeId ? (
                      <button
                        type="button"
                        disabled={deletingNodeId === editingNodeId}
                        onClick={() => {
                          const target = nodeLookup[editingNodeId];
                          if (target) void handleDeleteNode(target);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Konfirmasi Hapus Node
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteNodeId(editingNodeId)}
                        className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Hapus Node
                      </button>
                    )
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowNodeModal(false);
                      setEditingNodeId(null);
                      setConfirmDeleteNodeId(null);
                    }}
                    className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                  >
                    Batal
                  </button>
                  {nodeParent && nodeLookup[nodeParent] && (
                    <button
                      type="button"
                      disabled={savingNode}
                      onClick={() => void saveNodeCore(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-900 bg-amber-100 border border-amber-300 rounded-lg hover:bg-amber-200 disabled:opacity-50"
                    >
                      <Route className="w-3.5 h-3.5" />
                      Simpan &amp; Gambar Jalur Kabel
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={savingNode}
                    className="px-4 py-2 text-xs font-medium text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50"
                  >
                    {savingNode
                      ? 'Menyimpan...'
                      : editingNodeId
                      ? 'Simpan Perubahan'
                      : 'Simpan ke Peta'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Edit Koneksi Pelanggan -> ODP / Media Converter */}
      {editingCustomer && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[94vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Pengaturan Jalur ODP / Media Converter
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {editingCustomer.customerCode} — {editingCustomer.fullName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCustomer(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveCustomerLink(e)} className="p-5 space-y-3 text-xs overflow-y-auto flex-1 min-h-0">
              <CascadingOdpSelector
                nodes={nodes}
                customers={customers}
                selectedOdpId={custOdpId}
                excludeCustomerId={editingCustomer.id}
                allowedTypes={['ODP', 'MC', 'AP', 'ODC']}
                label="Hubungkan ke ODP / Media Converter (Pilih OLT → Port PON → Node)"
                emptyOptionLabel="— Putus Koneksi (Belum Terhubung ODP) —"
                onSelectOdp={(nextId) => {
                  setCustOdpId(nextId);
                  const nextOdp = nextId ? nodeLookup[nextId] : undefined;
                  if (nextOdp?.splitterMode === 'dual_ratio') {
                    setCustBranch('ratio2_tap');
                  } else {
                    setCustBranch('tap');
                  }
                  if (nextOdp) {
                    if (nextId === editingCustomer.odpId && editingCustomer.odpPortNumber) {
                      setCustOdpPortNumber(editingCustomer.odpPortNumber);
                    } else {
                      setCustOdpPortNumber(
                        pickFirstAvailableOdpPort(nextOdp, customers, editingCustomer.id)
                      );
                    }
                  } else {
                    setCustOdpPortNumber(undefined);
                  }
                }}
              />

              {custOdpId && nodeLookup[custOdpId] && (
                <OdpPortSelector
                  odpNode={nodeLookup[custOdpId]}
                  customers={customers}
                  selectedPort={custOdpPortNumber}
                  onSelectPort={setCustOdpPortNumber}
                  excludeCustomerId={editingCustomer.id}
                  compact
                />
              )}

              {custOdpId &&
                (nodeLookup[custOdpId]?.splitterMode === 'ratio' ||
                  nodeLookup[custOdpId]?.splitterMode === 'dual_ratio') && (() => {
                  const odp = nodeLookup[custOdpId];
                  if (odp.splitterMode === 'dual_ratio') {
                    return (
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">
                          Port pada ODP 2× Ratio ({odp.splitterSpec} + {odp.secondaryRatioSpec})
                        </label>
                        <select
                          value={custBranch}
                          onChange={(e) => setCustBranch(e.target.value as PortBranchType)}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                        >
                          <option value="ratio2_tap">
                            Drop Lokal / PLC ({odp.secondaryPlcSpec && odp.secondaryPlcSpec !== 'none' ? `PLC ${odp.secondaryPlcSpec}` : 'Tap Ratio #2'})
                          </option>
                          <option value="ratio1_tap">
                            Cabang Ratio #1 ({odp.branch1Label || 'Jalur 1'})
                          </option>
                          <option value="ratio2_thru">
                            Cabang Ratio #2 ({odp.branch2Label || 'Jalur 2'})
                          </option>
                        </select>
                      </div>
                    );
                  }
                  return (
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        Port pada ODP Splitter Ratio ({odp.splitterSpec})
                      </label>
                      <select
                        value={custBranch}
                        onChange={(e) => setCustBranch(e.target.value as PortBranchType)}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                      >
                        <option value="tap">Port Tap / Drop (Normal menuju PLC/Pelanggan)</option>
                        <option value="thru">
                          Port Thru{odp.branch1Label ? ` (${odp.branch1Label})` : ''} (Langsung dari output besar)
                        </option>
                      </select>
                    </div>
                  );
                })()}

              {custOdpId && nodeLookup[custOdpId] && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-medium text-slate-600">
                    <span>Pratinjau Jalur &amp; Perkiraan Redaman:</span>
                    {customerModalOpticalPreview?.oltSourceCode && (
                      <span className="font-mono font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded px-1.5 py-0.5 text-[10px]">
                        {customerModalOpticalPreview.oltSourceCode}
                        {customerModalOpticalPreview.oltSourcePort
                          ? ` · ${customerModalOpticalPreview.oltSourcePort}`
                          : ''}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {buildChainLabels(custOdpId, nodeLookup).map((n) => (
                      <React.Fragment key={n.id}>
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border ${getNodeBadgeClass(n.type)}`}
                        >
                          {n.code}
                        </span>
                        <span className="text-slate-400">→</span>
                      </React.Fragment>
                    ))}
                    <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded border bg-emerald-50 text-emerald-800 border-emerald-200">
                      {editingCustomer.customerCode}
                    </span>
                  </div>
                  {customerModalOpticalPreview && customerModalOpticalPreview.linked && (() => {
                    const grade = getOpticalSignalGrade(customerModalOpticalPreview.estimatedRxDbm);
                    return (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200">
                        <span className="font-mono text-[11px] text-slate-700">
                          Dropcore: {customerModalOpticalPreview.dropLengthMeters} m · Est. RX:{' '}
                          <strong>{customerModalOpticalPreview.estimatedRxDbm} dBm</strong>
                        </span>
                        <span className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border ${grade.badgeClass}`}>
                          {grade.label}
                        </span>
                      </div>
                    );
                  })()}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Latitude Rumah</label>
                  <input
                    type="number"
                    step="0.000001"
                    value={custLat}
                    onChange={(e) => setCustLat(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Longitude Rumah</label>
                  <input
                    type="number"
                    step="0.000001"
                    value={custLng}
                    onChange={(e) => setCustLng(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {custOdpId && nodeLookup[custOdpId] && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = editingCustomer;
                      setEditingCustomer(null);
                      startEditingCustomerCable(target);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100"
                  >
                    <Route className="w-3 h-3" />
                    Edit Rute Kabel Dropcore di Peta
                  </button>
                )}
                {focusedTarget && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustLat(Number(focusedTarget.lat.toFixed(6)));
                      setCustLng(Number(focusedTarget.lng.toFixed(6)));
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-violet-700 bg-violet-50 border border-violet-200 rounded-lg hover:bg-violet-100"
                  >
                    <Crosshair className="w-3 h-3" />
                    Pakai Titik Fokus ({focusedTarget.lat.toFixed(4)}, {focusedTarget.lng.toFixed(4)})
                  </button>
                )}
              </div>

              {customerLinkError && (
                <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {customerLinkError}
                </div>
              )}

              <div className="pt-2 flex flex-wrap justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingCustomer(null)}
                  className="px-4 py-2 font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Batal
                </button>
                {custOdpId && nodeLookup[custOdpId] && (
                  <button
                    type="button"
                    disabled={savingCustomerLink}
                    onClick={() => void saveCustomerLinkCore(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 font-semibold text-amber-900 bg-amber-100 border border-amber-300 rounded-lg hover:bg-amber-200 disabled:opacity-50"
                  >
                    <Route className="w-3.5 h-3.5" />
                    Simpan &amp; Gambar Jalur Kabel
                  </button>
                )}
                <button
                  type="submit"
                  disabled={savingCustomerLink}
                  className="px-4 py-2 font-medium text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50"
                >
                  {savingCustomerLink ? 'Menyimpan...' : 'Simpan Jalur'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Attach Customer Modal from ODP/MC Map Card */}
      {quickAttachTargetNode && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
              <div>
                <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-emerald-600" />
                  Pasang Pelanggan ke {quickAttachTargetNode.code}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {quickAttachTargetNode.type} · {quickAttachTargetNode.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQuickAttachTargetNode(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveQuickAttach(e)} className="p-5 space-y-3.5 text-xs overflow-y-auto flex-1 min-h-0">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Pilih Pelanggan (PPPoE / Hotspot Bulanan)
                </label>
                <select
                  value={quickAttachCustId}
                  onChange={(e) => {
                    const nextCid = e.target.value;
                    setQuickAttachCustId(nextCid);
                    setQuickAttachPort(
                      pickFirstAvailableOdpPort(quickAttachTargetNode, customers, nextCid)
                    );
                  }}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-xs"
                >
                  {customers.length === 0 ? (
                    <option value="">Belum ada pelanggan</option>
                  ) : (
                    customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.customerCode} — {c.fullName}
                        {c.odpId ? ` (Saat ini: ${nodeLookup[c.odpId]?.code || 'Terhubung'})` : ' (Belum ada ODP)'}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <OdpPortSelector
                odpNode={quickAttachTargetNode}
                customers={customers}
                selectedPort={quickAttachPort}
                onSelectPort={setQuickAttachPort}
                excludeCustomerId={quickAttachCustId}
                compact
              />

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Kode Kabel Dropcore</label>
                  <input
                    type="text"
                    value={quickAttachDropCode}
                    onChange={(e) => setQuickAttachDropCode(e.target.value)}
                    maxLength={24}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Slack Dropcore (m)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={quickAttachDropSlack}
                    onChange={(e) => setQuickAttachDropSlack(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono text-xs tabular-nums"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setQuickAttachTargetNode(null)}
                  className="px-4 py-2 font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingQuickAttach || !quickAttachCustId}
                  className="px-4 py-2 font-medium text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50"
                >
                  {savingQuickAttach ? 'Menghubungkan...' : 'Hubungkan ke Port'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Guided Full Chain Topology Wizard */}
      {showChainWizard && (
        <TopologyChainWizardModal
          uid={uid}
          defaultCenter={focusedTarget ? { lat: focusedTarget.lat, lng: focusedTarget.lng } : mapCenter}
          nodes={nodes}
          customers={customers}
          mikrotikRouters={mikrotikRouters}
          onClose={() => setShowChainWizard(false)}
          onCompleted={handleWizardCompleted}
        />
      )}
    </div>
  );
};
