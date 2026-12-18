import React from 'react';
import {
  Check,
  Crosshair,
  GitBranch,
  Link2,
  Pencil,
  Plus,
  Route,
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
  parseCableMeta,
  parseCableWaypoints,
  type CustomerOpticalEstimate,
  type LatLngPoint,
  type NodeOpticalEstimate,
} from '../utils/fiberOptics';

export type SchematicSelectedPin =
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

export type SchematicSelectedCable =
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

export type SchematicEditingCable =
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

interface SchematicTopologyMapProps {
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
  focusedTarget: { lat: number; lng: number; label: string } | null;
  selectedPin: SchematicSelectedPin;
  selectedCable: SchematicSelectedCable;
  editingCable: SchematicEditingCable;
  addingMode: boolean;
  pendingMapPickType: NodeType;
  isAdmin: boolean;
  confirmDeleteNodeId: string | null;
  deletingNodeId: string | null;
  confirmUnlinkCustomerId: string | null;
  onSelectPin: (pin: SchematicSelectedPin) => void;
  onSelectCable: (cable: SchematicSelectedCable) => void;
  onCanvasPickLatLng: (pt: LatLngPoint) => void;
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

const SVG_W = 1000;
const SVG_H = 560;
const PAD_X = 72;
const PAD_Y = 58;

const SHORT_LABELS: Record<NodeType, string> = {
  SERVER: 'SRV',
  OLT: 'OLT',
  ODC: 'ODC',
  ODP: 'ODP',
  AP: 'AP',
  MC: 'MC',
};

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

export const SchematicTopologyMap: React.FC<SchematicTopologyMapProps> = ({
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
  onCanvasPickLatLng,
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
  const isNodeVisible = (id: string) => !visibleNodeIds || visibleNodeIds.has(id);
  const isCustVisible = (id: string) => !visibleCustomerIds || visibleCustomerIds.has(id);
  const allPts: LatLngPoint[] = [];
  for (const n of nodes) allPts.push({ lat: n.lat, lng: n.lng });
  for (const c of customers) allPts.push({ lat: c.lat, lng: c.lng });
  for (const l of salesLeads) {
    if (l.stage !== 'batal' && l.stage !== 'aktif') {
      allPts.push({ lat: l.lat, lng: l.lng });
    }
  }
  if (focusedTarget) allPts.push({ lat: focusedTarget.lat, lng: focusedTarget.lng });

  if (allPts.length === 0) {
    allPts.push({ lat: -6.2312, lng: 106.8535 });
  }

  let minLat = allPts[0].lat;
  let maxLat = allPts[0].lat;
  let minLng = allPts[0].lng;
  let maxLng = allPts[0].lng;

  for (const p of allPts) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }

  const minSpan = 0.004;
  if (maxLat - minLat < minSpan) {
    const mid = (maxLat + minLat) / 2;
    minLat = mid - minSpan / 2;
    maxLat = mid + minSpan / 2;
  }
  if (maxLng - minLng < minSpan) {
    const mid = (maxLng + minLng) / 2;
    minLng = mid - minSpan / 2;
    maxLng = mid + minSpan / 2;
  }

  const latSpan = maxLat - minLat;
  const lngSpan = maxLng - minLng;

  const project = (lat: number, lng: number) => {
    const x = PAD_X + ((lng - minLng) / lngSpan) * (SVG_W - PAD_X * 2);
    const y = PAD_Y + ((maxLat - lat) / latSpan) * (SVG_H - PAD_Y * 2);
    return { x, y };
  };

  const unproject = (x: number, y: number): LatLngPoint => {
    const normX = Math.max(0, Math.min(1, (x - PAD_X) / (SVG_W - PAD_X * 2)));
    const normY = Math.max(0, Math.min(1, (y - PAD_Y) / (SVG_H - PAD_Y * 2)));
    return {
      lat: Number((maxLat - normY * latSpan).toFixed(6)),
      lng: Number((minLng + normX * lngSpan).toFixed(6)),
    };
  };

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!addingMode && !editingCable) {
      onSelectPin(null);
      onSelectCable(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const svgX = ((e.clientX - rect.left) / rect.width) * SVG_W;
    const svgY = ((e.clientY - rect.top) / rect.height) * SVG_H;
    onCanvasPickLatLng(unproject(svgX, svgY));
  };

  return (
    <div className="relative w-full h-full bg-slate-950 overflow-hidden select-none">
      <svg
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        className={`w-full h-full ${addingMode || editingCable ? 'cursor-crosshair' : 'cursor-default'}`}
        onClick={handleSvgClick}
      >
        <defs>
          <pattern id="iqomedia-grid" width="50" height="50" patternUnits="userSpaceOnUse">
            <path d="M 50 0 L 0 0 0 50" fill="none" stroke="#1e293b" strokeWidth="1" />
          </pattern>
        </defs>

        <rect width={SVG_W} height={SVG_H} fill="#0f172a" />
        <rect width={SVG_W} height={SVG_H} fill="url(#iqomedia-grid)" />

        {/* Coverage circles */}
        {showRadius &&
          nodes
            .filter((n) => isNodeVisible(n.id))
            .map((node) => {
              const pt = project(node.lat, node.lng);
              const rPx = Math.max(18, Math.min(95, (node.coverageRadiusM || 120) * 0.25));
              const color = getNodeColor(node);
              return (
                <circle
                  key={`rad-${node.id}`}
                  cx={pt.x}
                  cy={pt.y}
                  r={rPx}
                  fill={color}
                  fillOpacity={0.09}
                  stroke={color}
                  strokeOpacity={0.35}
                  strokeWidth={1}
                  strokeDasharray="4 4"
                />
              );
            })}

        {/* Fiber cables: Node -> Parent */}
        {showFibers &&
          nodes.map((node) => {
            if (!node.parentNodeId) return null;
            if (!isNodeVisible(node.id) && !isNodeVisible(node.parentNodeId)) return null;
            if (editingCable?.kind === 'node' && editingCable.targetId === node.id) return null;
            const parent = nodeLookup[node.parentNodeId];
            if (!parent) return null;
            const wps = parseCableWaypoints(node.cableWaypoints);
            const meta = parseCableMeta(node.cableWaypoints);
            const pathPts: LatLngPoint[] = [
              { lat: parent.lat, lng: parent.lng },
              ...wps,
              { lat: node.lat, lng: node.lng },
            ];
            const pointsAttr = pathPts
              .map((p) => {
                const pr = project(p.lat, p.lng);
                return `${pr.x.toFixed(1)},${pr.y.toFixed(1)}`;
              })
              .join(' ');
            const isBackbone =
              meta.role === 'backbone' ||
              node.type === 'OLT' ||
              node.type === 'ODC' ||
              parent.type === 'SERVER';
            const isMcLink = meta.role === 'mc_link' || node.type === 'MC' || parent.type === 'MC';
            const baseColor = meta.tubeColor
              ? getCoreColorHex(meta.tubeColor)
              : isMcLink
              ? '#fb923c'
              : isBackbone
              ? '#38bdf8'
              : '#0ea5e9';
            const isTracedSeg = Boolean(
              highlightedNodeIds &&
                highlightedNodeIds.has(node.id) &&
                highlightedNodeIds.has(parent.id)
            );
            const isImpactedSeg = Boolean(impactedNodeIds && impactedNodeIds.has(node.id));
            const dimOther =
              (highlightedNodeIds && !isTracedSeg) || (impactedNodeIds && !isImpactedSeg);
            const lenM = calculatePathLengthMeters(
              { lat: parent.lat, lng: parent.lng },
              wps,
              { lat: node.lat, lng: node.lng }
            );
            const optics = nodeOpticsMap[node.id];
            const jcCount = countJointClosures(wps);
            const portTag = node.uplinkPortLabel ? ` [${node.uplinkPortLabel}]` : '';
            const segmentLabel = `${parent.code}${portTag} → ${node.code}`;
            const jcItems = wps.filter((w) => Boolean(w.isClosure));

            return (
              <g key={`cable-n-${node.id}`} opacity={dimOther ? 0.25 : 1}>
                {(isTracedSeg || isImpactedSeg) && (
                  <polyline
                    points={pointsAttr}
                    fill="none"
                    stroke={isImpactedSeg ? '#ef4444' : '#22d3ee'}
                    strokeWidth={7}
                    strokeOpacity={0.45}
                  />
                )}
                <polyline
                  points={pointsAttr}
                  fill="none"
                  stroke={isImpactedSeg ? '#f87171' : baseColor}
                  strokeWidth={isTracedSeg || isImpactedSeg ? 4 : isBackbone ? 3.2 : 2.4}
                  strokeOpacity={0.92}
                  strokeDasharray={meta.installType === 'Tanam' ? '8 4' : undefined}
                  className="cursor-pointer hover:opacity-100"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    const mid = pathPts[Math.floor(pathPts.length / 2)] || pathPts[0];
                    const specParts = [
                      meta.cableCode ? `Kode ${meta.cableCode}` : null,
                      meta.cores || null,
                      meta.tubeColor ? `Tube ${meta.tubeColor}` : null,
                      meta.installType || null,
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
                  }}
                />
                {jcItems.map((jc, jIdx) => {
                  const pr = project(jc.lat, jc.lng);
                  const jcCode = jc.closureCode?.trim() || `JC-${jIdx + 1}`;
                  const jcCores = jc.closureCores?.trim() || 'Tidak ditentukan';
                  return (
                    <g
                      key={`jc-${node.id}-${jIdx}`}
                      transform={`translate(${pr.x}, ${pr.y})`}
                      className="cursor-pointer"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onConfirmDeleteNode(null);
                        onConfirmUnlinkCustomer(null);
                        onSelectCable(null);
                        onSelectPin({
                          kind: 'closure',
                          item: {
                            nodeId: node.id,
                            segmentLabel,
                            code: jcCode,
                            cores: jcCores,
                            lat: jc.lat,
                            lng: jc.lng,
                          },
                        });
                      }}
                    >
                      <rect
                        x={-13}
                        y={-9}
                        width={26}
                        height={18}
                        rx={3}
                        fill="#4338ca"
                        stroke="#ffffff"
                        strokeWidth={1.5}
                      />
                      <text x={0} y={3} textAnchor="middle" fontSize="8.5" fontWeight="800" fill="#ffffff">
                        JC
                      </text>
                      <text y={18} textAnchor="middle" fontSize="8.5" fontWeight="600" fill="#c7d2fe">
                        {jcCode}
                      </text>
                    </g>
                  );
                })}
              </g>
            );
          })}

        {/* Fiber cables: Customer -> ODP */}
        {showFibers &&
          customers.map((cust) => {
            if (!cust.odpId) return null;
            if (!isCustVisible(cust.id)) return null;
            if (editingCable?.kind === 'customer' && editingCable.targetId === cust.id) return null;
            const odp = nodeLookup[cust.odpId];
            if (!odp || !isNodeVisible(odp.id)) return null;
            const wps = parseCableWaypoints(cust.cableWaypoints);
            const pathPts: LatLngPoint[] = [
              { lat: odp.lat, lng: odp.lng },
              ...wps,
              { lat: cust.lat, lng: cust.lng },
            ];
            const pointsAttr = pathPts
              .map((p) => {
                const pr = project(p.lat, p.lng);
                return `${pr.x.toFixed(1)},${pr.y.toFixed(1)}`;
              })
              .join(' ');
            const color =
              cust.billingStatus === 'isolir'
                ? '#f87171'
                : cust.billingStatus === 'belum_bayar'
                ? '#fbbf24'
                : '#34d399';
            const isTraced = highlightedCustomerId === cust.id;
            const isImpacted = Boolean(impactedCustomerIds && impactedCustomerIds.has(cust.id));
            const dimCust = (highlightedNodeIds && !isTraced) || (impactedNodeIds && !isImpacted);
            const lenM = calculatePathLengthMeters(
              { lat: odp.lat, lng: odp.lng },
              wps,
              { lat: cust.lat, lng: cust.lng }
            );
            const cOpt = customerOpticsMap[cust.id];

            return (
              <g key={`cable-c-${cust.id}`} opacity={dimCust ? 0.25 : 1}>
                {(isTraced || isImpacted) && (
                  <polyline
                    points={pointsAttr}
                    fill="none"
                    stroke={isImpacted ? '#ef4444' : '#22d3ee'}
                    strokeWidth={5.5}
                    strokeOpacity={0.45}
                  />
                )}
                <polyline
                  points={pointsAttr}
                  fill="none"
                  stroke={isImpacted ? '#f87171' : color}
                  strokeWidth={isTraced || isImpacted ? 3 : 2}
                  strokeDasharray="5 4"
                  className="cursor-pointer"
                  onClick={(ev) => {
                    ev.stopPropagation();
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
                  }}
                />
              </g>
            );
          })}

        {/* Active Editing Cable Preview */}
        {editingCable && (() => {
          const pts = [editingCable.start, ...editingCable.waypoints, editingCable.end];
          const pointsAttr = pts
            .map((p) => {
              const pr = project(p.lat, p.lng);
              return `${pr.x.toFixed(1)},${pr.y.toFixed(1)}`;
            })
            .join(' ');
          return (
            <g>
              <polyline
                points={pointsAttr}
                fill="none"
                stroke="#f59e0b"
                strokeWidth={4}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {editingCable.waypoints.map((wp, idx) => {
                const pr = project(wp.lat, wp.lng);
                if (wp.isClosure) {
                  const jcCode = wp.closureCode?.trim() || `JC-${idx + 1}`;
                  return (
                    <g key={`wp-${idx}`} transform={`translate(${pr.x}, ${pr.y})`}>
                      <rect
                        x={-16}
                        y={-10}
                        width={32}
                        height={20}
                        rx={4}
                        fill="#4338ca"
                        stroke="#ffffff"
                        strokeWidth={2}
                      />
                      <text x={0} y={3} textAnchor="middle" fontSize="8.5" fontWeight="bold" fill="#ffffff">
                        {jcCode}
                      </text>
                    </g>
                  );
                }
                return (
                  <g key={`wp-${idx}`}>
                    <circle cx={pr.x} cy={pr.y} r={7} fill="#f59e0b" stroke="#ffffff" strokeWidth={2} />
                    <text
                      x={pr.x}
                      y={pr.y + 3}
                      textAnchor="middle"
                      fontSize="9"
                      fontWeight="bold"
                      fill="#0f172a"
                    >
                      {idx + 1}
                    </text>
                  </g>
                );
              })}
            </g>
          );
        })()}

        {/* Sales Leads */}
        {showLeads &&
          salesLeads
            .filter((l) => l.stage !== 'batal' && l.stage !== 'aktif')
            .map((lead) => {
              const pr = project(lead.lat, lead.lng);
              return (
                <g
                  key={`lead-${lead.id}`}
                  transform={`translate(${pr.x}, ${pr.y})`}
                  className="cursor-pointer"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onSelectCable(null);
                    onSelectPin({ kind: 'lead', item: lead });
                  }}
                >
                  <rect
                    x={-24}
                    y={-10}
                    width={48}
                    height={20}
                    rx={4}
                    fill="#fef3c7"
                    stroke="#f59e0b"
                    strokeWidth={1.5}
                  />
                  <text x={0} y={3.5} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#92400e">
                    Prospek
                  </text>
                </g>
              );
            })}

        {/* Customers */}
        {showCustomers &&
          customers
            .filter((c) => isCustVisible(c.id))
            .map((cust) => {
              const pr = project(cust.lat, cust.lng);
              const fill =
                cust.billingStatus === 'lunas'
                  ? '#10b981'
                  : cust.billingStatus === 'belum_bayar'
                  ? '#f59e0b'
                  : '#ef4444';
              const isTraced = highlightedCustomerId === cust.id;
              const isImpacted = Boolean(impactedCustomerIds && impactedCustomerIds.has(cust.id));
              const dim = (highlightedNodeIds && !isTraced) || (impactedNodeIds && !isImpacted);
              const strokeCol = isImpacted ? '#ef4444' : isTraced ? '#22d3ee' : '#ffffff';
              return (
                <g
                  key={`cust-${cust.id}`}
                  transform={`translate(${pr.x}, ${pr.y})`}
                  opacity={dim ? 0.3 : 1}
                  className="cursor-pointer"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onConfirmUnlinkCustomer(null);
                    onSelectCable(null);
                    onSelectPin({ kind: 'customer', item: cust });
                  }}
                >
                  <circle r={7} fill={fill} stroke={strokeCol} strokeWidth={2.2} />
                  <text
                    y={18}
                    textAnchor="middle"
                    fontSize="9.5"
                    fontWeight="600"
                    fill="#cbd5e1"
                  >
                    {cust.customerCode}
                  </text>
                </g>
              );
            })}

        {/* Nodes */}
        {showNodes &&
          nodes
            .filter((n) => isNodeVisible(n.id))
            .map((node) => {
              const pr = project(node.lat, node.lng);
              const fill = getNodeColor(node);
              const isTraced = Boolean(highlightedNodeIds && highlightedNodeIds.has(node.id));
              const isImpacted = Boolean(impactedNodeIds && impactedNodeIds.has(node.id));
              const dim = (highlightedNodeIds && !isTraced) || (impactedNodeIds && !isImpacted);
              const strokeCol = isImpacted ? '#ef4444' : isTraced ? '#22d3ee' : '#ffffff';
              return (
                <g
                  key={`node-${node.id}`}
                  transform={`translate(${pr.x}, ${pr.y})`}
                  opacity={dim ? 0.3 : 1}
                  className="cursor-pointer"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onConfirmDeleteNode(null);
                    onSelectCable(null);
                    onSelectPin({ kind: 'node', item: node });
                  }}
                >
                  <rect
                    x={-18}
                    y={-13}
                    width={36}
                    height={24}
                    rx={6}
                    fill={fill}
                    stroke={strokeCol}
                    strokeWidth={2.2}
                  />
                  <text x={0} y={2.5} textAnchor="middle" fontSize="10" fontWeight="700" fill="#ffffff">
                    {SHORT_LABELS[node.type]}
                  </text>
                  <text y={23} textAnchor="middle" fontSize="10" fontWeight="600" fill="#f8fafc">
                    {node.code}
                  </text>
                </g>
              );
            })}

        {/* Focused Coordinate Target */}
        {focusedTarget && (() => {
          const pr = project(focusedTarget.lat, focusedTarget.lng);
          return (
            <g
              transform={`translate(${pr.x}, ${pr.y})`}
              className="cursor-pointer"
              onClick={(ev) => {
                ev.stopPropagation();
                onSelectCable(null);
                onSelectPin({ kind: 'target', item: focusedTarget });
              }}
            >
              <circle r={13} fill="#7c3aed" fillOpacity={0.35} stroke="#c4b5fd" strokeWidth={2} />
              <circle r={6} fill="#7c3aed" stroke="#ffffff" strokeWidth={2} />
            </g>
          );
        })()}
      </svg>

      {/* Coordinate bounds badge */}
      <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded bg-slate-900/90 border border-slate-700 text-[10px] font-mono text-slate-300">
        Peta Topologi Koordinat · {nodes.length} Node · {customers.length} Pelanggan
      </div>

      {/* Floating Info Card for Selected Pin or Cable */}
      {(selectedPin || selectedCable) && (
        <div className="absolute top-3 right-3 w-72 max-w-[calc(100%-24px)] bg-white border border-slate-200 rounded-xl shadow-lg p-3.5 text-xs space-y-2 z-20">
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
                Panjang Jalur: <strong>{selectedCable.lengthMeters} m</strong> ({selectedCable.waypointCount} titik belok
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
              node.type === 'SERVER' && node.mikrotikRouterId ? routerLookup[node.mikrotikRouterId] : undefined;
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
                  Uplink: {parent ? `${parent.code}` : 'Root'}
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
                  Port {node.usedPorts}/{node.capacityPorts} · {childNodeCountByParent[node.id] || 0} sub-node ·{' '}
                  {customerCountByNode[node.id] || 0} pelanggan
                </div>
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
                          + MC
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
                          + ODC
                        </button>
                        <button
                          type="button"
                          onClick={() => onSpawnChildNode(node, 'ODP')}
                          className="inline-flex items-center gap-1 px-2 py-1 bg-sky-600 text-white rounded text-[10px] font-medium"
                        >
                          <Plus className="w-3 h-3" />
                          + ODP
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
                        Hapus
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
            const cust = customers.find((c) => c.id === selectedPin.item.id) || selectedPin.item;
            const linkedOdp = cust.odpId ? nodeLookup[cust.odpId] : undefined;
            const cOpt = customerOpticsMap[cust.id];
            return (
              <div className="space-y-1.5 text-slate-700">
                <div>{cust.address}</div>
                <div>ODP: {linkedOdp ? linkedOdp.code : 'Belum Terhubung'}</div>
                {cOpt?.linked && cOpt.oltSourceCode && (
                  <div className="text-[11px] text-indigo-800 bg-indigo-50/70 border border-indigo-200 rounded px-2 py-1 font-mono">
                    OLT: <strong>{cOpt.oltSourceCode}</strong>
                    {cOpt.oltSourcePort ? ` · ${cOpt.oltSourcePort}` : ''}
                  </div>
                )}
                {cOpt?.linked && (
                  <div className="text-[11px] bg-slate-50 border border-slate-200 rounded p-1.5">
                    Est. Rx ONT: <strong>{cOpt.estimatedRxDbm} dBm</strong> · Drop {cOpt.dropLengthMeters} m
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
                    {cust.odpId && (
                      confirmUnlinkCustomerId === cust.id ? (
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
                      )
                    )}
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
