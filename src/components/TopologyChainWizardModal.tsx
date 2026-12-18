import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Cable,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  LocateFixed,
  Route,
  Router,
  Server,
  Users,
  X,
} from 'lucide-react';
import type {
  Customer,
  MikrotikRouter,
  NetworkNode,
  NodeType,
  PortBranchType,
  SplitterMode,
} from '../types';
import { createNetworkNode, updateCustomerTopologyLink } from '../services/firestoreService';
import {
  CABLE_CORE_OPTIONS,
  CABLE_ROLE_LABELS,
  calculateCustomerOpticalBudget,
  calculateNodeOpticalBudget,
  getCoreColorHex,
  getOltPonTxDbm,
  getOpticalSignalGrade,
  MC_MODEL_OPTIONS,
  MC_WAVELENGTH_OPTIONS,
  normalizePonLabel,
  pickFirstAvailableOdpPort,
  PLC_SPLITTERS,
  RATIO_SPLITTERS,
  serializeCableData,
  TIA598_CORE_COLORS,
  type CableInstallType,
  type CableRole,
  type CableSegmentMeta,
  type LatLngPoint,
} from '../utils/fiberOptics';
import { OdpPortSelector } from './OdpPortSelector';

export interface WizardChainCompletedPayload {
  createdNodeIds: string[];
  finalNodeId?: string;
  linkedCustomerId?: string;
  drawCableTarget?:
    | { kind: 'node'; nodeId: string }
    | { kind: 'customer'; customerId: string };
  focusLat: number;
  focusLng: number;
}

interface TopologyChainWizardModalProps {
  uid: string;
  defaultCenter: LatLngPoint;
  nodes: NetworkNode[];
  customers: Customer[];
  mikrotikRouters: MikrotikRouter[];
  onClose: () => void;
  onCompleted: (result: WizardChainCompletedPayload) => void;
}

const STEPS = [
  { id: 1, title: 'MikroTik Core', icon: Router },
  { id: 2, title: 'OLT & Port PON', icon: Server },
  { id: 3, title: 'Kabel Backbone & Node', icon: Cable },
  { id: 4, title: 'Pelanggan & Simpan', icon: Users },
] as const;

export const TopologyChainWizardModal: React.FC<TopologyChainWizardModalProps> = ({
  uid,
  defaultCenter,
  nodes,
  customers,
  mikrotikRouters,
  onClose,
  onCompleted,
}) => {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const serverNodes = useMemo(
    () => nodes.filter((n) => n.type === 'SERVER'),
    [nodes]
  );
  const oltNodes = useMemo(() => nodes.filter((n) => n.type === 'OLT'), [nodes]);
  const nodeLookup = useMemo(() => {
    const rec: Record<string, NetworkNode> = {};
    for (const n of nodes) rec[n.id] = n;
    return rec;
  }, [nodes]);

  // --- Step 1: MikroTik / SERVER ---
  const [serverMode, setServerMode] = useState<'existing' | 'new'>(
    serverNodes.length > 0 ? 'existing' : 'new'
  );
  const [selectedServerId, setSelectedServerId] = useState<string>(
    serverNodes[0]?.id || ''
  );
  const [newServerRouterId, setNewServerRouterId] = useState<string>(
    mikrotikRouters[0]?.id || ''
  );
  const [newServerCode, setNewServerCode] = useState<string>(() => {
    const first = mikrotikRouters[0];
    if (first) {
      const slug = (first.identity || first.name)
        .toUpperCase()
        .replace(/[^A-Z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 14);
      return slug ? `SRV-${slug}` : 'SRV-CORE-01';
    }
    return `SRV-CORE-${String(serverNodes.length + 1).padStart(2, '0')}`;
  });
  const [newServerName, setNewServerName] = useState<string>(
    mikrotikRouters[0]?.name || 'Server Router MikroTik Pusat'
  );
  const [newServerArea, setNewServerArea] = useState('NOC Pusat');
  const [newServerLat, setNewServerLat] = useState(defaultCenter.lat);
  const [newServerLng, setNewServerLng] = useState(defaultCenter.lng);

  // --- Step 2: OLT & PON ---
  const matchingOltsForServer = useMemo(() => {
    if (serverMode === 'existing' && selectedServerId) {
      const under = oltNodes.filter((n) => n.parentNodeId === selectedServerId);
      return under.length > 0 ? under : oltNodes;
    }
    return oltNodes;
  }, [serverMode, selectedServerId, oltNodes]);

  const [oltMode, setOltMode] = useState<'existing' | 'new'>(
    matchingOltsForServer.length > 0 ? 'existing' : 'new'
  );
  const [selectedOltId, setSelectedOltId] = useState<string>(
    matchingOltsForServer[0]?.id || ''
  );
  const [newOltCode, setNewOltCode] = useState<string>(
    `OLT-${String(oltNodes.length + 1).padStart(2, '0')}`
  );
  const [newOltName, setNewOltName] = useState('OLT GPON/EPON Utama');
  const [newOltPorts, setNewOltPorts] = useState(8);
  const [newOltTxDbm, setNewOltTxDbm] = useState(7.0);
  const [newOltLat, setNewOltLat] = useState(
    Number((defaultCenter.lat + 0.00015).toFixed(6))
  );
  const [newOltLng, setNewOltLng] = useState(
    Number((defaultCenter.lng + 0.00015).toFixed(6))
  );
  const [selectedPonPort, setSelectedPonPort] = useState('PON 1');

  // --- Step 3: Backbone Cable & Downstream Node (ODC / ODP / MC) ---
  const [targetNodeType, setTargetNodeType] = useState<'ODP' | 'ODC' | 'MC'>('ODP');
  const [intermediateParentId, setIntermediateParentId] = useState<string>('');
  const [nodeCode, setNodeCode] = useState<string>(() => {
    const cnt = nodes.filter((n) => n.type === 'ODP').length + 1;
    return `ODP-01-${String(cnt).padStart(2, '0')}`;
  });
  const [nodeName, setNodeName] = useState('ODP Distribusi Area');
  const [nodeArea, setNodeArea] = useState('RW 05');
  const [nodeCapacity, setNodeCapacity] = useState(8);
  const [nodeLat, setNodeLat] = useState(
    Number((defaultCenter.lat + 0.00065).toFixed(6))
  );
  const [nodeLng, setNodeLng] = useState(
    Number((defaultCenter.lng + 0.00055).toFixed(6))
  );
  const [splitterMode, setSplitterMode] = useState<SplitterMode>('plc');
  const [splitterSpec, setSplitterSpec] = useState('1:8');
  const [secondaryRatio, setSecondaryRatio] = useState('20:80');
  const [secondaryPlc, setSecondaryPlc] = useState('none');
  const [branch1Label, setBranch1Label] = useState('');
  const [branch2Label, setBranch2Label] = useState('');
  const [parentBranch, setParentBranch] = useState<PortBranchType>('auto');
  const [spliceCount, setSpliceCount] = useState(2);

  // Cable Backbone metadata
  const [cableRole, setCableRole] = useState<CableRole>('backbone');
  const [cableCode, setCableCode] = useState('BB-FO-01');
  const [cableCores, setCableCores] = useState('24 Core');
  const [tubeColor, setTubeColor] = useState('Biru');
  const [installType, setInstallType] = useState<CableInstallType>('Udara');
  const [slackMeters, setSlackMeters] = useState(15);

  // Media Converter specs
  const [mcModel, setMcModel] = useState(MC_MODEL_OPTIONS[0]);
  const [mcWavelength, setMcWavelength] = useState(MC_WAVELENGTH_OPTIONS[0]);
  const [mcTxDbm, setMcTxDbm] = useState(-3.0);
  const [mcPowerSource, setMcPowerSource] = useState('Adaptor 5V Rumah/Tiang');
  const [mcRegenerate, setMcRegenerate] = useState(true);

  // --- Step 4: Optional Customer attachment ---
  const [attachCustomer, setAttachCustomer] = useState<boolean>(false);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(() => {
    const unlinked = customers.find((c) => !c.odpId);
    return unlinked?.id || customers[0]?.id || '';
  });
  const [custPortNumber, setCustPortNumber] = useState<number | undefined>(1);
  const [custBranch, setCustBranch] = useState<PortBranchType>('tap');
  const [dropCableCode, setDropCableCode] = useState('DC-01');
  const [dropSlackMeters, setDropSlackMeters] = useState(10);
  const [custLat, setCustLat] = useState(
    Number((defaultCenter.lat + 0.00095).toFixed(6))
  );
  const [custLng, setCustLng] = useState(
    Number((defaultCenter.lng + 0.00085).toFixed(6))
  );

  // Helpers
  const effectiveServerSummary = useMemo(() => {
    if (serverMode === 'existing' && selectedServerId && nodeLookup[selectedServerId]) {
      const s = nodeLookup[selectedServerId];
      return { code: s.code, name: s.name, lat: s.lat, lng: s.lng };
    }
    return {
      code: newServerCode || 'SRV-NEW',
      name: newServerName || 'Server MikroTik',
      lat: newServerLat,
      lng: newServerLng,
    };
  }, [
    serverMode,
    selectedServerId,
    nodeLookup,
    newServerCode,
    newServerName,
    newServerLat,
    newServerLng,
  ]);

  const effectiveOltSummary = useMemo(() => {
    if (oltMode === 'existing' && selectedOltId && nodeLookup[selectedOltId]) {
      const o = nodeLookup[selectedOltId];
      return {
        id: o.id,
        code: o.code,
        name: o.name,
        lat: o.lat,
        lng: o.lng,
        capacityPorts: o.capacityPorts || 8,
        txDbm: getOltPonTxDbm(o, selectedPonPort),
      };
    }
    return {
      id: '__NEW_OLT__',
      code: newOltCode || 'OLT-NEW',
      name: newOltName || 'OLT Baru',
      lat: newOltLat,
      lng: newOltLng,
      capacityPorts: newOltPorts,
      txDbm: newOltTxDbm,
    };
  }, [
    oltMode,
    selectedOltId,
    nodeLookup,
    selectedPonPort,
    newOltCode,
    newOltName,
    newOltLat,
    newOltLng,
    newOltPorts,
    newOltTxDbm,
  ]);

  // Existing ODC/ODP/MC under chosen OLT + PON for chaining
  const existingNodesOnPon = useMemo(() => {
    if (oltMode !== 'existing' || !selectedOltId) return [];
    const normPon = normalizePonLabel(selectedPonPort);
    return nodes.filter((n) => {
      if (n.type !== 'ODC' && n.type !== 'ODP' && n.type !== 'MC') return false;
      const opt = calculateNodeOpticalBudget(n, nodeLookup);
      return (
        opt.oltSourceNodeId === selectedOltId &&
        (!normPon || normalizePonLabel(opt.oltSourcePort) === normPon)
      );
    });
  }, [oltMode, selectedOltId, selectedPonPort, nodes, nodeLookup]);

  const availablePonPorts = useMemo(() => {
    const maxP = Math.max(1, Math.min(32, effectiveOltSummary.capacityPorts || 8));
    return Array.from({ length: maxP }, (_, idx) => {
      const label = `PON ${idx + 1}`;
      const existingOlt = oltMode === 'existing' ? nodeLookup[selectedOltId] : undefined;
      const usedCodes = existingOlt
        ? nodes
            .filter(
              (n) =>
                n.parentNodeId === existingOlt.id &&
                normalizePonLabel(n.uplinkPortLabel) === label
            )
            .map((n) => n.code)
        : [];
      const tx = existingOlt ? getOltPonTxDbm(existingOlt, label) : newOltTxDbm;
      return { label, usedCodes, tx };
    });
  }, [effectiveOltSummary.capacityPorts, oltMode, nodeLookup, selectedOltId, nodes, newOltTxDbm]);

  const handleSelectTargetType = (nextType: 'ODP' | 'ODC' | 'MC') => {
    setTargetNodeType(nextType);
    if (nextType === 'ODC') {
      setNodeCode(`ODC-${String(nodes.filter((n) => n.type === 'ODC').length + 1).padStart(2, '0')}`);
      setNodeName('Kabinet ODC Backbone');
      setNodeCapacity(24);
      setSplitterMode('plc');
      setSplitterSpec('1:4');
      setCableRole('backbone');
      setCableCores('24 Core');
    } else if (nextType === 'MC') {
      setNodeCode(`MC-${String(nodes.filter((n) => n.type === 'MC').length + 1).padStart(2, '0')}`);
      setNodeName('Media Converter HTB Area');
      setNodeCapacity(4);
      setSplitterMode('none');
      setCableRole('mc_link');
      setCableCores('2 Core');
    } else {
      setNodeCode(`ODP-${String(nodes.filter((n) => n.type === 'ODP').length + 1).padStart(2, '0')}`);
      setNodeName('Tiang ODP Distribusi');
      setNodeCapacity(8);
      setSplitterMode('plc');
      setSplitterSpec('1:8');
      setCableRole(intermediateParentId ? 'distribusi' : 'feeder');
      setCableCores(intermediateParentId ? '4 Core' : '12 Core');
    }
  };

  // Live simulated node & customer optical budget preview
  const previewResult = useMemo(() => {
    const tempLookup: Record<string, NetworkNode> = { ...nodeLookup };
    const simServerId = serverMode === 'existing' && selectedServerId ? selectedServerId : '__SIM_SRV__';
    if (simServerId === '__SIM_SRV__') {
      tempLookup[simServerId] = {
        id: simServerId,
        code: newServerCode || 'SRV-01',
        type: 'SERVER',
        name: newServerName || 'MikroTik',
        lat: Number(newServerLat) || defaultCenter.lat,
        lng: Number(newServerLng) || defaultCenter.lng,
        capacityPorts: 16,
        usedPorts: 0,
        status: 'online',
        coverageRadiusM: 600,
        area: newServerArea,
        ownerId: uid,
      };
    }

    const simOltId = oltMode === 'existing' && selectedOltId ? selectedOltId : '__SIM_OLT__';
    if (simOltId === '__SIM_OLT__') {
      tempLookup[simOltId] = {
        id: simOltId,
        code: newOltCode || 'OLT-01',
        type: 'OLT',
        name: newOltName || 'OLT',
        lat: Number(newOltLat) || defaultCenter.lat,
        lng: Number(newOltLng) || defaultCenter.lng,
        parentNodeId: simServerId,
        oltTxPowerDbm: Number(newOltTxDbm) || 7.0,
        capacityPorts: Number(newOltPorts) || 8,
        usedPorts: 0,
        status: 'online',
        coverageRadiusM: 450,
        area: newServerArea,
        ownerId: uid,
      };
    }

    const parentIdForTarget = intermediateParentId || simOltId;
    const cableMeta: CableSegmentMeta = {
      role: cableRole,
      cableCode: cableCode.trim() || undefined,
      cores: cableCores,
      tubeColor,
      installType,
      slackMeters: Math.max(0, Number(slackMeters) || 0),
      ...(targetNodeType === 'MC'
        ? {
            mcModel,
            mcWavelength,
            mcTxDbm: Number(mcTxDbm),
            mcPowerSource: mcPowerSource.trim() || undefined,
            mcRegenerate,
          }
        : {}),
    };

    const simTargetId = '__SIM_TARGET__';
    const simTarget: NetworkNode = {
      id: simTargetId,
      code: nodeCode || targetNodeType,
      type: targetNodeType,
      name: nodeName || targetNodeType,
      lat: Number(nodeLat) || defaultCenter.lat,
      lng: Number(nodeLng) || defaultCenter.lng,
      parentNodeId: parentIdForTarget,
      uplinkPortLabel: !intermediateParentId ? selectedPonPort : undefined,
      parentPortBranch: intermediateParentId ? parentBranch : 'auto',
      cableWaypoints: serializeCableData([], cableMeta),
      splitterMode,
      splitterSpec: splitterMode !== 'none' ? splitterSpec : undefined,
      secondaryRatioSpec: splitterMode === 'dual_ratio' ? secondaryRatio : undefined,
      secondaryPlcSpec:
        (splitterMode === 'ratio' || splitterMode === 'dual_ratio') && secondaryPlc !== 'none'
          ? secondaryPlc
          : undefined,
      branch1Label: branch1Label.trim() || undefined,
      branch2Label: branch2Label.trim() || undefined,
      spliceCount: Math.max(0, Number(spliceCount) || 0),
      capacityPorts: Number(nodeCapacity) || 8,
      usedPorts: 0,
      status: 'online',
      coverageRadiusM: 120,
      area: nodeArea,
      ownerId: uid,
    };
    tempLookup[simTargetId] = simTarget;

    const nodeOptics = calculateNodeOpticalBudget(simTarget, tempLookup);
    const chosenCustomer = customers.find((c) => c.id === selectedCustomerId);
    let custOptics: ReturnType<typeof calculateCustomerOpticalBudget> | null = null;
    if (attachCustomer && chosenCustomer) {
      const dropMeta: CableSegmentMeta = {
        role: 'dropcore',
        cableCode: dropCableCode.trim() || undefined,
        cores: '1 Core (Dropcore)',
        installType: 'Udara',
        slackMeters: Math.max(0, Number(dropSlackMeters) || 0),
      };
      const simCust: Customer = {
        ...chosenCustomer,
        odpId: simTargetId,
        odpPortNumber: custPortNumber,
        customerBranch: custBranch,
        lat: Number(custLat) || chosenCustomer.lat,
        lng: Number(custLng) || chosenCustomer.lng,
        cableWaypoints: serializeCableData([], dropMeta),
      };
      custOptics = calculateCustomerOpticalBudget(simCust, tempLookup);
    }

    return { simTarget, nodeOptics, custOptics };
  }, [
    nodeLookup,
    serverMode,
    selectedServerId,
    newServerCode,
    newServerName,
    newServerLat,
    newServerLng,
    newServerArea,
    uid,
    defaultCenter,
    oltMode,
    selectedOltId,
    newOltCode,
    newOltName,
    newOltLat,
    newOltLng,
    newOltTxDbm,
    newOltPorts,
    intermediateParentId,
    cableRole,
    cableCode,
    cableCores,
    tubeColor,
    installType,
    slackMeters,
    targetNodeType,
    mcModel,
    mcWavelength,
    mcTxDbm,
    mcPowerSource,
    mcRegenerate,
    nodeCode,
    nodeName,
    nodeLat,
    nodeLng,
    selectedPonPort,
    parentBranch,
    splitterMode,
    splitterSpec,
    secondaryRatio,
    secondaryPlc,
    branch1Label,
    branch2Label,
    spliceCount,
    nodeCapacity,
    nodeArea,
    customers,
    selectedCustomerId,
    attachCustomer,
    dropCableCode,
    dropSlackMeters,
    custPortNumber,
    custBranch,
    custLat,
    custLng,
  ]);

  const handleSelectCustomerChange = (cid: string) => {
    setSelectedCustomerId(cid);
    const found = customers.find((c) => c.id === cid);
    if (found) {
      setCustLat(Number(found.lat.toFixed(6)));
      setCustLng(Number(found.lng.toFixed(6)));
    }
  };

  const handleSaveWizard = async (drawMode: 'none' | 'backbone' | 'dropcore') => {
    setErrorMsg('');
    if (serverMode === 'new' && (newServerCode.trim().length < 2 || newServerName.trim().length < 2)) {
      setErrorMsg('Lengkapi Kode dan Nama Server MikroTik (min. 2 karakter).');
      setStep(1);
      return;
    }
    if (oltMode === 'new' && (newOltCode.trim().length < 2 || newOltName.trim().length < 2)) {
      setErrorMsg('Lengkapi Kode dan Nama OLT (min. 2 karakter).');
      setStep(2);
      return;
    }
    if (nodeCode.trim().length < 2 || nodeName.trim().length < 2) {
      setErrorMsg('Lengkapi Kode dan Nama Node ODP/ODC/MC (min. 2 karakter).');
      setStep(3);
      return;
    }

    setSaving(true);
    try {
      const createdIds: string[] = [];

      // 1. Resolve or create SERVER
      let finalServerId = selectedServerId;
      if (serverMode === 'new' || !finalServerId || !nodeLookup[finalServerId]) {
        finalServerId = await createNetworkNode(uid, {
          code: newServerCode.trim(),
          name: newServerName.trim(),
          type: 'SERVER',
          lat: Number(newServerLat),
          lng: Number(newServerLng),
          mikrotikRouterId: newServerRouterId || undefined,
          capacityPorts: 16,
          usedPorts: 0,
          status: 'online',
          coverageRadiusM: 650,
          area: newServerArea.trim() || 'NOC Pusat',
        });
        createdIds.push(finalServerId);
      }

      // 2. Resolve or create OLT
      let finalOltId = selectedOltId;
      if (oltMode === 'new' || !finalOltId || !nodeLookup[finalOltId]) {
        const uplinkMeta = serializeCableData([], {
          role: 'uplink_mikrotik',
          cores: 'Patchcord SFP/UTP',
          installType: 'Indoor',
        });
        finalOltId = await createNetworkNode(uid, {
          code: newOltCode.trim(),
          name: newOltName.trim(),
          type: 'OLT',
          lat: Number(newOltLat),
          lng: Number(newOltLng),
          parentNodeId: finalServerId,
          uplinkPortLabel: 'Uplink 1',
          cableWaypoints: uplinkMeta,
          oltTxPowerDbm: Number(newOltTxDbm),
          capacityPorts: Math.max(1, Math.min(64, Math.round(Number(newOltPorts) || 8))),
          usedPorts: 0,
          status: 'online',
          coverageRadiusM: 450,
          area: newServerArea.trim() || 'NOC Pusat',
        });
        createdIds.push(finalOltId);
      }

      // 3. Create Target Backbone / Distribution Node (ODC / ODP / MC)
      const parentForNode = intermediateParentId || finalOltId;
      const meta: CableSegmentMeta = {
        role: cableRole,
        cableCode: cableCode.trim() || undefined,
        cores: cableCores,
        tubeColor,
        installType,
        slackMeters: Math.max(0, Math.round(Number(slackMeters) || 0)),
        ...(targetNodeType === 'MC'
          ? {
              mcModel,
              mcWavelength,
              mcTxDbm: Number(mcTxDbm),
              mcPowerSource: mcPowerSource.trim() || undefined,
              mcRegenerate,
            }
          : {}),
      };
      const finalNodeId = await createNetworkNode(uid, {
        code: nodeCode.trim(),
        name: nodeName.trim(),
        type: targetNodeType,
        lat: Number(nodeLat),
        lng: Number(nodeLng),
        parentNodeId: parentForNode,
        uplinkPortLabel: !intermediateParentId ? selectedPonPort : undefined,
        parentPortBranch: intermediateParentId ? parentBranch : 'auto',
        cableWaypoints: serializeCableData([], meta),
        splitterMode,
        splitterSpec: splitterMode !== 'none' ? splitterSpec : undefined,
        secondaryRatioSpec: splitterMode === 'dual_ratio' ? secondaryRatio : undefined,
        secondaryPlcSpec:
          (splitterMode === 'ratio' || splitterMode === 'dual_ratio') && secondaryPlc !== 'none'
            ? secondaryPlc
            : undefined,
        branch1Label:
          (splitterMode === 'ratio' || splitterMode === 'dual_ratio') && branch1Label.trim()
            ? branch1Label.trim()
            : undefined,
        branch2Label:
          splitterMode === 'dual_ratio' && branch2Label.trim() ? branch2Label.trim() : undefined,
        spliceCount: Math.max(0, Math.min(20, Math.round(Number(spliceCount) || 0))),
        capacityPorts: Math.max(1, Math.round(Number(nodeCapacity) || 8)),
        usedPorts: attachCustomer && selectedCustomerId ? 1 : 0,
        status: 'online',
        coverageRadiusM: targetNodeType === 'ODC' ? 220 : targetNodeType === 'MC' ? 90 : 120,
        area: nodeArea.trim() || 'Area Distribusi',
      });
      createdIds.push(finalNodeId);

      // 4. Attach Customer if selected
      let linkedCustomerId: string | undefined;
      if (attachCustomer && selectedCustomerId) {
        const cust = customers.find((c) => c.id === selectedCustomerId);
        if (cust) {
          const dropMeta = serializeCableData([], {
            role: 'dropcore',
            cableCode: dropCableCode.trim() || undefined,
            cores: '1 Core (Dropcore)',
            installType: 'Udara',
            slackMeters: Math.max(0, Math.round(Number(dropSlackMeters) || 0)),
          });
          await updateCustomerTopologyLink(cust.id, {
            odpId: finalNodeId,
            odpPortNumber: custPortNumber || 1,
            lat: Number(custLat),
            lng: Number(custLng),
            customerBranch: custBranch,
            cableWaypoints: dropMeta,
          });
          linkedCustomerId = cust.id;
        }
      }

      onCompleted({
        createdNodeIds: createdIds,
        finalNodeId,
        linkedCustomerId,
        drawCableTarget:
          drawMode === 'backbone'
            ? { kind: 'node', nodeId: finalNodeId }
            : drawMode === 'dropcore' && linkedCustomerId
            ? { kind: 'customer', customerId: linkedCustomerId }
            : undefined,
        focusLat: Number(nodeLat),
        focusLng: Number(nodeLng),
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan rantai topologi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[94vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0 bg-slate-50/70">
          <div>
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Route className="w-4 h-4 text-sky-600" />
              Wizard Pembuatan Rantai Jaringan Lengkap
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              MikroTik Core → OLT → Port PON → Kabel Backbone → ODC/ODP atau Media Converter → Pelanggan
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Chain Preview Strip + Stepper */}
        <div className="px-5 py-3 border-b border-slate-200 bg-white space-y-2.5 shrink-0">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {STEPS.map((s) => {
              const Icon = s.icon;
              const active = step === s.id;
              const passed = step > s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setStep(s.id)}
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-left text-xs transition-colors ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900'
                      : passed
                      ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span className="font-mono font-bold text-[11px]">{s.id}.</span>
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="font-medium truncate">{s.title}</span>
                </button>
              );
            })}
          </div>

          {/* Live Horizontal Chain Summary */}
          <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-[11px] font-mono">
            <span className="px-1.5 py-0.5 rounded bg-violet-100 text-violet-900 font-semibold">
              {effectiveServerSummary.code}
            </span>
            <ArrowRight className="w-3 h-3 text-slate-400" />
            <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white font-semibold">
              {effectiveOltSummary.code}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-900 font-semibold">
              {selectedPonPort} (+{effectiveOltSummary.txDbm} dBm)
            </span>
            <ArrowRight className="w-3 h-3 text-slate-400" />
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-slate-300 text-slate-800">
              <span
                className="w-2 h-2 rounded-full inline-block"
                style={{ backgroundColor: getCoreColorHex(tubeColor) }}
              />
              {cableCores} · {tubeColor}
            </span>
            <ArrowRight className="w-3 h-3 text-slate-400" />
            <span
              className={`px-1.5 py-0.5 rounded font-semibold ${
                targetNodeType === 'MC'
                  ? 'bg-orange-100 text-orange-900'
                  : 'bg-sky-100 text-sky-900'
              }`}
            >
              [{targetNodeType}] {nodeCode || '...'} ({previewResult.nodeOptics.dropPortDbm} dBm)
            </span>
            {attachCustomer && selectedCustomerId && (
              <>
                <ArrowRight className="w-3 h-3 text-slate-400" />
                <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 font-semibold">
                  {customers.find((c) => c.id === selectedCustomerId)?.customerCode || 'PLG'}
                  {previewResult.custOptics
                    ? ` (${previewResult.custOptics.estimatedRxDbm} dBm)`
                    : ''}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Step Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4 text-xs">
          {step === 1 && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={serverNodes.length === 0}
                  onClick={() => setServerMode('existing')}
                  className={`px-3.5 py-2 rounded-lg border font-medium ${
                    serverMode === 'existing'
                      ? 'bg-violet-600 text-white border-violet-600'
                      : 'bg-white text-slate-700 border-slate-200 disabled:opacity-40'
                  }`}
                >
                  Pilih Server MikroTik Terdaftar ({serverNodes.length})
                </button>
                <button
                  type="button"
                  onClick={() => setServerMode('new')}
                  className={`px-3.5 py-2 rounded-lg border font-medium ${
                    serverMode === 'new'
                      ? 'bg-violet-600 text-white border-violet-600'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  + Buat Node MikroTik Baru di Map
                </button>
              </div>

              {serverMode === 'existing' ? (
                <div className="space-y-2">
                  <label className="block font-medium text-slate-700">
                    Pilih Node Server / Router MikroTik Core
                  </label>
                  <select
                    value={selectedServerId}
                    onChange={(e) => setSelectedServerId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {serverNodes.map((srv) => (
                      <option key={srv.id} value={srv.id}>
                        {srv.code} — {srv.name} ({srv.lat.toFixed(5)}, {srv.lng.toFixed(5)})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-violet-50/50 border border-violet-200 rounded-xl p-4">
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-violet-950 mb-1">
                      Tautkan ke Router MikroTik
                    </label>
                    <select
                      value={newServerRouterId}
                      onChange={(e) => {
                        setNewServerRouterId(e.target.value);
                        const r = mikrotikRouters.find((x) => x.id === e.target.value);
                        if (r) {
                          setNewServerName(r.name);
                          const slug = (r.identity || r.name)
                            .toUpperCase()
                            .replace(/[^A-Z0-9-]+/g, '-')
                            .slice(0, 14);
                          if (slug) setNewServerCode(`SRV-${slug}`);
                        }
                      }}
                      className="w-full px-3 py-2 border border-violet-200 rounded-lg bg-white"
                    >
                      <option value="">-- Server NOC Umum (Manual) --</option>
                      {mikrotikRouters.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} ({r.host}:{r.apiPort} · {r.status})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Kode Server</label>
                    <input
                      type="text"
                      value={newServerCode}
                      onChange={(e) => setNewServerCode(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Nama Lokasi / NOC</label>
                    <input
                      type="text"
                      value={newServerName}
                      onChange={(e) => setNewServerName(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Area</label>
                    <input
                      type="text"
                      value={newServerArea}
                      onChange={(e) => setNewServerArea(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Latitude</label>
                      <input
                        type="number"
                        step="0.000001"
                        value={newServerLat}
                        onChange={(e) => setNewServerLat(Number(e.target.value))}
                        className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Longitude</label>
                      <input
                        type="number"
                        step="0.000001"
                        value={newServerLng}
                        onChange={(e) => setNewServerLng(Number(e.target.value))}
                        className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={oltNodes.length === 0}
                  onClick={() => setOltMode('existing')}
                  className={`px-3.5 py-2 rounded-lg border font-medium ${
                    oltMode === 'existing'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 disabled:opacity-40'
                  }`}
                >
                  Pilih OLT Terdaftar ({oltNodes.length})
                </button>
                <button
                  type="button"
                  onClick={() => setOltMode('new')}
                  className={`px-3.5 py-2 rounded-lg border font-medium ${
                    oltMode === 'new'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  + Tambah OLT Baru
                </button>
              </div>

              {oltMode === 'existing' ? (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Pilih Perangkat OLT
                  </label>
                  <select
                    value={selectedOltId}
                    onChange={(e) => setSelectedOltId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {oltNodes.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.code} — {o.name} ({o.capacityPorts || 8} PON · TX {o.oltTxPowerDbm ?? 7} dBm)
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Kode OLT</label>
                    <input
                      type="text"
                      value={newOltCode}
                      onChange={(e) => setNewOltCode(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Nama OLT</label>
                    <input
                      type="text"
                      value={newOltName}
                      onChange={(e) => setNewOltName(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Jumlah Port PON</label>
                    <select
                      value={newOltPorts}
                      onChange={(e) => setNewOltPorts(Number(e.target.value))}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                    >
                      {[2, 4, 8, 16, 32].map((p) => (
                        <option key={p} value={p}>
                          {p} Port PON
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Daya SFP TX Default (dBm)</label>
                    <input
                      type="number"
                      step="0.5"
                      value={newOltTxDbm}
                      onChange={(e) => setNewOltTxDbm(Number(e.target.value))}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Latitude OLT</label>
                    <input
                      type="number"
                      step="0.000001"
                      value={newOltLat}
                      onChange={(e) => setNewOltLat(Number(e.target.value))}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Longitude OLT</label>
                    <input
                      type="number"
                      step="0.000001"
                      value={newOltLng}
                      onChange={(e) => setNewOltLng(Number(e.target.value))}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                    />
                  </div>
                </div>
              )}

              {/* PON Port Grid Picker */}
              <div className="bg-indigo-50/60 border border-indigo-200 rounded-xl p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-indigo-950">
                    Pilih Port PON OLT ({effectiveOltSummary.code})
                  </span>
                  <span className="font-mono text-[11px] text-indigo-800">
                    Terpilih: {selectedPonPort} (+{effectiveOltSummary.txDbm} dBm)
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {availablePonPorts.map((p) => {
                    const active = selectedPonPort === p.label;
                    return (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => {
                          setSelectedPonPort(p.label);
                          setIntermediateParentId('');
                        }}
                        className={`p-2 rounded-lg border text-left transition-colors ${
                          active
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-800 border-indigo-200 hover:bg-indigo-50'
                        }`}
                      >
                        <div className="flex items-center justify-between font-mono font-semibold text-[11px]">
                          <span>{p.label}</span>
                          <span>{p.tx >= 0 ? `+${p.tx}` : p.tx} dBm</span>
                        </div>
                        <div
                          className={`text-[10px] truncate mt-0.5 ${
                            active ? 'text-indigo-100' : 'text-slate-500'
                          }`}
                        >
                          {p.usedCodes.length > 0 ? p.usedCodes.join(', ') : 'Kosong / Siap'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              {/* Target Device Type Selector */}
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { type: 'ODC', label: 'ODC (Kabinet Feeder)', desc: 'Dari OLT PON via Kabel Backbone' },
                    { type: 'ODP', label: 'ODP (Tiang Pelanggan)', desc: 'Langsung PON atau estafet ODC/ODP' },
                    { type: 'MC', label: 'Media Converter (MC)', desc: 'HTB / Switch FO P2P & Regenerasi' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.type}
                    type="button"
                    onClick={() => handleSelectTargetType(item.type)}
                    className={`p-3 rounded-xl border text-left transition-colors ${
                      targetNodeType === item.type
                        ? item.type === 'MC'
                          ? 'bg-orange-50 border-orange-400 text-orange-950'
                          : 'bg-sky-50 border-sky-400 text-sky-950'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-semibold text-xs">{item.label}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{item.desc}</div>
                  </button>
                ))}
              </div>

              {/* Optional Intermediate parent on this OLT+PON */}
              {existingNodesOnPon.length > 0 && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                  <label className="block font-medium text-slate-700">
                    Titik Sumber Kabel di {effectiveOltSummary.code} · {selectedPonPort}
                  </label>
                  <select
                    value={intermediateParentId}
                    onChange={(e) => setIntermediateParentId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="">
                      Langsung dari {effectiveOltSummary.code} ({selectedPonPort})
                    </option>
                    {existingNodesOnPon.map((n) => (
                      <option key={n.id} value={n.id}>
                        Estafet dari [{n.type}] {n.code} — {n.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Cable Backbone Specifications */}
              <div className="bg-sky-50/60 border border-sky-200 rounded-xl p-4 space-y-3">
                <div className="font-semibold text-sky-950 flex items-center gap-1.5">
                  <Cable className="w-4 h-4 text-sky-600" />
                  Spesifikasi Kabel Backbone / Distribusi
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Fungsi Segmen Kabel
                    </label>
                    <select
                      value={cableRole}
                      onChange={(e) => setCableRole(e.target.value as CableRole)}
                      className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
                    >
                      {(Object.keys(CABLE_ROLE_LABELS) as CableRole[])
                        .filter((r) => r !== 'dropcore')
                        .map((r) => (
                          <option key={r} value={r}>
                            {CABLE_ROLE_LABELS[r]}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Kode Label Kabel
                    </label>
                    <input
                      type="text"
                      value={cableCode}
                      onChange={(e) => setCableCode(e.target.value)}
                      placeholder="BB-FO-01"
                      className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Kapasitas Core
                    </label>
                    <select
                      value={cableCores}
                      onChange={(e) => setCableCores(e.target.value)}
                      className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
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
                      value={tubeColor}
                      onChange={(e) => setTubeColor(e.target.value)}
                      className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
                    >
                      {TIA598_CORE_COLORS.map((tc) => (
                        <option key={tc.name} value={tc.name}>
                          #{tc.index} — {tc.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Metode Pemasangan
                    </label>
                    <select
                      value={installType}
                      onChange={(e) => setInstallType(e.target.value as CableInstallType)}
                      className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="Udara">Udara (Tiang / Klem)</option>
                      <option value="Tanam">Tanam (Duct / HDPE)</option>
                      <option value="Indoor">Indoor (Rack / Tray)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Cadangan / Slack (meter)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={500}
                      value={slackMeters}
                      onChange={(e) => setSlackMeters(Number(e.target.value))}
                      className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white tabular-nums"
                    />
                  </div>
                </div>
              </div>

              {/* Node Details + Splitter or Media Converter */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Kode {targetNodeType}
                  </label>
                  <input
                    type="text"
                    value={nodeCode}
                    onChange={(e) => setNodeCode(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Nama Lokasi {targetNodeType}
                  </label>
                  <input
                    type="text"
                    value={nodeName}
                    onChange={(e) => setNodeName(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">Area / RW</label>
                  <input
                    type="text"
                    value={nodeArea}
                    onChange={(e) => setNodeArea(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              {targetNodeType === 'MC' ? (
                <div className="bg-orange-50/70 border border-orange-200 rounded-xl p-4 space-y-3">
                  <div className="font-semibold text-orange-950 flex items-center gap-1.5">
                    <Cpu className="w-4 h-4 text-orange-600" />
                    Konfigurasi Media Converter (HTB / Switch FO)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Model / Tipe Perangkat MC
                      </label>
                      <select
                        value={mcModel}
                        onChange={(e) => setMcModel(e.target.value)}
                        className="w-full px-2.5 py-2 border border-orange-200 rounded-lg bg-white"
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
                        Wavelength / Pasangan BiDi
                      </label>
                      <select
                        value={mcWavelength}
                        onChange={(e) => setMcWavelength(e.target.value)}
                        className="w-full px-2.5 py-2 border border-orange-200 rounded-lg bg-white"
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
                        value={mcTxDbm}
                        onChange={(e) => setMcTxDbm(Number(e.target.value))}
                        className="w-full px-2.5 py-2 border border-orange-200 rounded-lg bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Sumber Listrik (Power)
                      </label>
                      <input
                        type="text"
                        value={mcPowerSource}
                        onChange={(e) => setMcPowerSource(e.target.value)}
                        className="w-full px-2.5 py-2 border border-orange-200 rounded-lg bg-white"
                      />
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-orange-950 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mcRegenerate}
                      onChange={(e) => setMcRegenerate(e.target.checked)}
                      className="rounded border-orange-300 text-orange-600"
                    />
                    Aktifkan regenerasi sinyal optik (Estafet MC ke node berikutnya mulai ulang dari TX {mcTxDbm} dBm)
                  </label>
                </div>
              ) : (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Mode Splitter
                    </label>
                    <select
                      value={splitterMode}
                      onChange={(e) => setSplitterMode(e.target.value as SplitterMode)}
                      className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="plc">Pasif PLC</option>
                      <option value="ratio">1× Ratio (FBT)</option>
                      <option value="dual_ratio">2× Ratio (2 Arah)</option>
                      <option value="none">Tanpa Splitter</option>
                    </select>
                  </div>
                  {splitterMode === 'plc' && (
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Kapasitas PLC
                      </label>
                      <select
                        value={splitterSpec}
                        onChange={(e) => setSplitterSpec(e.target.value)}
                        className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
                      >
                        {PLC_SPLITTERS.map((s) => (
                          <option key={s.code} value={s.code}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  {(splitterMode === 'ratio' || splitterMode === 'dual_ratio') && (
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Splitter Ratio #1
                      </label>
                      <select
                        value={splitterSpec}
                        onChange={(e) => setSplitterSpec(e.target.value)}
                        className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
                      >
                        {RATIO_SPLITTERS.map((s) => (
                          <option key={s.code} value={s.code}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Kapasitas Port &amp; Sambungan
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        min={1}
                        max={256}
                        value={nodeCapacity}
                        onChange={(e) => setNodeCapacity(Number(e.target.value))}
                        title="Port Max"
                        className="w-full px-2 py-2 border border-slate-200 rounded-lg bg-white tabular-nums"
                      />
                      <input
                        type="number"
                        min={0}
                        max={20}
                        value={spliceCount}
                        onChange={(e) => setSpliceCount(Number(e.target.value))}
                        title="Jumlah Splice"
                        className="w-full px-2 py-2 border border-slate-200 rounded-lg bg-white tabular-nums"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Coordinates */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Latitude {targetNodeType}
                  </label>
                  <input
                    type="number"
                    step="0.000001"
                    value={nodeLat}
                    onChange={(e) => setNodeLat(Number(e.target.value))}
                    className="w-full px-2.5 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Longitude {targetNodeType}
                  </label>
                  <input
                    type="number"
                    step="0.000001"
                    value={nodeLng}
                    onChange={(e) => setNodeLng(Number(e.target.value))}
                    className="w-full px-2.5 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.geolocation?.getCurrentPosition((pos) => {
                      setNodeLat(Number(pos.coords.latitude.toFixed(6)));
                      setNodeLng(Number(pos.coords.longitude.toFixed(6)));
                    });
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50"
                >
                  <LocateFixed className="w-3.5 h-3.5 text-sky-600" />
                  Ambil GPS Saat Ini
                </button>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                    <Activity className="w-4 h-4 text-sky-600" />
                    Ringkasan Redaman Optik Segmen Backbone → {nodeCode}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${
                      getOpticalSignalGrade(previewResult.nodeOptics.dropPortDbm).badgeClass
                    }`}
                  >
                    {getOpticalSignalGrade(previewResult.nodeOptics.dropPortDbm).label}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px] text-slate-700">
                  <div>TX OLT: {previewResult.nodeOptics.oltTxPowerDbm} dBm</div>
                  <div>Masuk Node: {previewResult.nodeOptics.incomingDbm} dBm</div>
                  <div className="font-semibold text-sky-900">
                    Output Drop: {previewResult.nodeOptics.dropPortDbm} dBm
                  </div>
                  <div>Jarak: {previewResult.nodeOptics.totalFiberMeters} m</div>
                </div>
              </div>

              <label className="flex items-center gap-2.5 p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl cursor-pointer">
                <input
                  type="checkbox"
                  checked={attachCustomer}
                  onChange={(e) => setAttachCustomer(e.target.checked)}
                  className="rounded border-emerald-300 text-emerald-600"
                />
                <div>
                  <div className="font-semibold text-emerald-950">
                    Sekaligus hubungkan pelanggan ke {nodeCode} ({targetNodeType})
                  </div>
                  <div className="text-[11px] text-emerald-800">
                    Pilih pelanggan PPPoE / Hotspot Bulanan, nomor port, dan kabel dropcore.
                  </div>
                </div>
              </label>

              {attachCustomer && (
                <div className="border border-slate-200 rounded-xl p-4 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        Pilih Pelanggan Terdaftar
                      </label>
                      <select
                        value={selectedCustomerId}
                        onChange={(e) => handleSelectCustomerChange(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                      >
                        {customers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.customerCode} — {c.fullName}
                            {!c.odpId ? ' [Belum Ada ODP]' : ` [ODP: ${nodeLookup[c.odpId]?.code || '-'}]`}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        Kode Dropcore &amp; Slack (m)
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={dropCableCode}
                          onChange={(e) => setDropCableCode(e.target.value)}
                          placeholder="DC-01"
                          className="w-full px-2.5 py-2 border border-slate-200 rounded-lg font-mono"
                        />
                        <input
                          type="number"
                          min={0}
                          max={200}
                          value={dropSlackMeters}
                          onChange={(e) => setDropSlackMeters(Number(e.target.value))}
                          className="w-full px-2.5 py-2 border border-slate-200 rounded-lg tabular-nums"
                        />
                      </div>
                    </div>
                  </div>

                  <OdpPortSelector
                    odpNode={previewResult.simTarget}
                    customers={[]}
                    selectedPort={custPortNumber ?? pickFirstAvailableOdpPort(previewResult.simTarget, [])}
                    onSelectPort={setCustPortNumber}
                    compact
                  />

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Latitude Rumah</label>
                      <input
                        type="number"
                        step="0.000001"
                        value={custLat}
                        onChange={(e) => setCustLat(Number(e.target.value))}
                        className="w-full px-2.5 py-2 border border-slate-200 rounded-lg font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Longitude Rumah</label>
                      <input
                        type="number"
                        step="0.000001"
                        value={custLng}
                        onChange={(e) => setCustLng(Number(e.target.value))}
                        className="w-full px-2.5 py-2 border border-slate-200 rounded-lg font-mono"
                      />
                    </div>
                  </div>

                  {previewResult.custOptics && (
                    <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                      <span>
                        Est. RX ONT Rumah: <strong>{previewResult.custOptics.estimatedRxDbm} dBm</strong> · Drop{' '}
                        {previewResult.custOptics.dropLengthMeters} m
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border font-semibold ${
                          getOpticalSignalGrade(previewResult.custOptics.estimatedRxDbm).badgeClass
                        }`}
                      >
                        {getOpticalSignalGrade(previewResult.custOptics.estimatedRxDbm).label}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            {step > 1 && (
              <button
                type="button"
                onClick={() => setStep((prev) => (prev > 1 ? ((prev - 1) as 1 | 2 | 3 | 4) : prev))}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-100"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Sebelumnya
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
            >
              Batal
            </button>
            {step < 4 ? (
              <button
                type="button"
                onClick={() => setStep((prev) => (prev < 4 ? ((prev + 1) as 1 | 2 | 3 | 4) : prev))}
                className="inline-flex items-center gap-1 px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800"
              >
                Lanjut
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveWizard('backbone')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-amber-100 text-amber-950 border border-amber-300 rounded-lg hover:bg-amber-200 disabled:opacity-50"
                >
                  <Route className="w-3.5 h-3.5" />
                  Simpan &amp; Gambar Jalur Backbone
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveWizard('none')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-sky-600 text-white rounded-lg hover:bg-sky-700 disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {saving ? 'Menyimpan...' : 'Simpan Rantai ke Peta'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
