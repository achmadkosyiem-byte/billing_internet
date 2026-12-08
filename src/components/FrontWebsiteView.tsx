import React, { useState } from 'react';
import { Check, MapPin, Phone, Router, Ticket, Wifi } from 'lucide-react';
import { createSalesLead } from '../services/firestoreService';
import type { InternetPackage, NetworkNode, WebsiteConfig } from '../types';
import { formatRupiah } from '../utils/format';

interface FrontWebsiteViewProps {
  config: WebsiteConfig;
  packages: InternetPackage[];
  nodes: NetworkNode[];
  isAuthenticated: boolean;
  onOpenLogin: () => void;
  onBackToDashboard?: () => void;
}

const HOTSPOT_TIERS = [
  { name: 'Paket 3 Jam', speed: '5 Mbps', duration: '3 Jam', price: 3000 },
  { name: 'Harian 24 Jam', speed: '10 Mbps', duration: '24 Jam', price: 7000 },
  { name: 'Mingguan 7 Hari', speed: '15 Mbps', duration: '7 Hari', price: 30000 },
];

export const FrontWebsiteView: React.FC<FrontWebsiteViewProps> = ({
  config,
  packages,
  nodes,
  isAuthenticated,
  onOpenLogin,
  onBackToDashboard,
}) => {
  const activePackages = packages.filter((p) => p.active);
  const [imgFailed, setImgFailed] = useState(false);

  // Form PSB publik
  const [prospectName, setProspectName] = useState('');
  const [phone, setPhone] = useState('');
  const [area, setArea] = useState('');
  const [packageId, setPackageId] = useState(activePackages[0]?.id || 'pkg_home_20');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedMsg, setSubmittedMsg] = useState<string | null>(null);

  const onlineNodes = nodes.filter((n) => n.status === 'online').length;
  const apNodes = nodes.filter((n) => n.type === 'AP' || n.type === 'ODP').length;

  const handleSelectPackage = (pkgId: string) => {
    setPackageId(pkgId);
    const el = document.getElementById('daftar');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleSubmitRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setSubmittedMsg(null);
    const selectedPkg = activePackages.find((p) => p.id === packageId) || activePackages[0];
    try {
      await createSalesLead('public_web', {
        prospectName: prospectName.trim(),
        area: area.trim(),
        packageId: selectedPkg?.id || 'pkg_home_20',
        packageName: selectedPkg?.name || 'Paket Internet Fiber',
        salesRepName: 'Pendaftaran Website',
        stage: 'prospek',
        estimatedFee:
          (selectedPkg?.monthlyPrice || 150000) + (selectedPkg?.installationFee || 150000),
        commissionAmount: selectedPkg?.salesBonus || 35000,
        lat: -6.2315 + (Math.random() - 0.5) * 0.004,
        lng: 106.8535 + (Math.random() - 0.5) * 0.004,
        notes: `WA: ${phone.trim()}${notes.trim() ? ` · ${notes.trim()}` : ''}`,
      });
      setSubmittedMsg(
        'Pendaftaran pemasangan Anda telah masuk ke antrean survey tim teknis kami.'
      );
      setProspectName('');
      setPhone('');
      setArea('');
      setNotes('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-white text-slate-900 flex flex-col">
      {/* Optional Promo Announcement Bar */}
      {config.promoBanner.trim() !== '' && (
        <div className="bg-sky-700 text-white px-4 py-2 text-xs text-center font-medium">
          {config.promoBanner}
        </div>
      )}

      {/* 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-6">
          <a
            href="#beranda"
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            {config.brandName || 'NusaNet Fiber'}
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a href="#beranda" className="hover:text-slate-900 transition-colors whitespace-nowrap">
              Beranda
            </a>
            {config.showPackages && (
              <a href="#paket" className="hover:text-slate-900 transition-colors whitespace-nowrap">
                Paket Fiber
              </a>
            )}
            {config.showHotspotPromo && (
              <a href="#hotspot" className="hover:text-slate-900 transition-colors whitespace-nowrap">
                Hotspot Voucher
              </a>
            )}
            {config.showLeadForm && (
              <a href="#daftar" className="hover:text-slate-900 transition-colors whitespace-nowrap">
                Daftar Pasang Baru
              </a>
            )}
          </nav>

          <div className="shrink-0">
            {isAuthenticated && onBackToDashboard ? (
              <button
                type="button"
                onClick={onBackToDashboard}
                className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 transition-colors whitespace-nowrap shrink-0"
              >
                Kembali ke Panel
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenLogin}
                className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 transition-colors whitespace-nowrap shrink-0"
              >
                Masuk Portal
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section id="beranda" className="border-b border-slate-200 bg-slate-50/70">
        <div className="max-w-6xl mx-auto px-6 py-16 md:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-6 space-y-6">
            <div className="text-xs font-semibold uppercase tracking-wider text-sky-700">
              Jaringan RT-RW Net · {config.coverageArea}
            </div>
            <h1
              className="font-bold tracking-tight text-slate-900 text-balance leading-[1.12]"
              style={{ fontSize: 'clamp(2.15rem, 3.6vw, 3.25rem)' }}
            >
              {config.heroTitle}
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-xl">
              {config.heroSubtitle}
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              {config.showLeadForm && (
                <a
                  href="#daftar"
                  className="px-5 py-3 text-sm font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 transition-colors whitespace-nowrap"
                >
                  Daftar Pasang Baru
                </a>
              )}
              <button
                type="button"
                onClick={isAuthenticated && onBackToDashboard ? onBackToDashboard : onOpenLogin}
                className="px-5 py-3 text-sm font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                {isAuthenticated ? 'Buka Dashboard' : 'Masuk Pelanggan / Admin'}
              </button>
            </div>

            <div className="pt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
              <span>{onlineNodes} Node Jaringan Aktif</span>
              <span>·</span>
              <span>{apNodes} Titik ODP &amp; Hotspot</span>
              <span>·</span>
              <span>WA Layanan {config.whatsappNumber}</span>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="relative aspect-[16/10] w-full rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
              {!imgFailed ? (
                <img
                  src="/src/assets/images/hero_fiber_network_1796724083923.jpg"
                  alt="Infrastruktur jaringan fiber optik RT-RW Net di lingkungan perumahan"
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-slate-100">
                  <Router className="w-10 h-10 text-sky-600 mb-3" />
                  <div className="text-sm font-semibold text-slate-900">
                    Infrastruktur Fiber Optik {config.brandName}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">{config.coverageArea}</div>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Paket Internet Bulanan */}
      {config.showPackages && (
        <section id="paket" className="max-w-6xl mx-auto px-6 py-16 w-full">
          <div className="max-w-2xl space-y-2 mb-10">
            <h2 className="text-2xl md:text-3xl font-bold tracking-tight text-slate-900">
              Paket Internet Fiber Rumahan &amp; UMKM
            </h2>
            <p className="text-sm text-slate-600">
              Tanpa FUP tersembunyi, pemantauan redaman optik otomatis 24 jam, dan dukungan teknisi lokal.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {activePackages.map((pkg, idx) => {
              const featured = idx === 1;
              return (
                <div
                  key={pkg.id}
                  className={`rounded-xl border p-6 flex flex-col justify-between bg-white ${
                    featured ? 'border-sky-500 ring-1 ring-sky-500/20' : 'border-slate-200'
                  }`}
                >
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-slate-900">{pkg.name}</span>
                      <span className="text-xs font-semibold text-sky-700 tabular-nums">
                        {pkg.speedMbps} Mbps
                      </span>
                    </div>

                    <div className="pt-1">
                      <span className="text-3xl font-bold text-slate-900 tabular-nums">
                        {formatRupiah(pkg.monthlyPrice)}
                      </span>
                      <span className="text-xs text-slate-500"> / bulan</span>
                    </div>

                    <ul className="space-y-2.5 pt-2 text-xs text-slate-600 border-t border-slate-100">
                      <li className="flex items-center gap-2 pt-2">
                        <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>Unlimited kuota tanpa batas FUP</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>Router Wi-Fi ONT dipinjamkan</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>
                          Biaya pasang baru{' '}
                          <span className="font-semibold text-slate-800 tabular-nums">
                            {formatRupiah(pkg.installationFee)}
                          </span>
                        </span>
                      </li>
                    </ul>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleSelectPackage(pkg.id)}
                    className={`mt-6 w-full py-2.5 px-4 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      featured
                        ? 'bg-sky-600 text-white hover:bg-sky-700'
                        : 'bg-slate-100 text-slate-900 hover:bg-slate-200'
                    }`}
                  >
                    Pilih Paket Ini
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Hotspot Voucher Promo */}
      {config.showHotspotPromo && (
        <section id="hotspot" className="bg-slate-50 border-y border-slate-200">
          <div className="max-w-6xl mx-auto px-6 py-16">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
              <div className="lg:col-span-5 space-y-3">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-sky-700">
                  <Wifi className="w-4 h-4" />
                  Voucher Hotspot Warga
                </div>
                <h2 className="text-2xl font-bold tracking-tight text-slate-900">
                  Akses Wi-Fi Harian Praktis di Titik Hotspot RT
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Tersedia kode voucher fleksibel di warung mitra terdekat dan balai warga tanpa biaya berlangganan bulanan.
                </p>
              </div>

              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-4">
                {HOTSPOT_TIERS.map((tier) => (
                  <div
                    key={tier.name}
                    className="bg-white border border-slate-200 rounded-xl p-5 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <Ticket className="w-4 h-4 text-sky-600" />
                      <span className="text-xs font-medium text-slate-500">{tier.duration}</span>
                    </div>
                    <div className="text-sm font-semibold text-slate-900">{tier.name}</div>
                    <div className="text-xl font-bold text-slate-900 tabular-nums">
                      {formatRupiah(tier.price)}
                    </div>
                    <div className="text-xs text-slate-500">Kecepatan hingga {tier.speed}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Form Pendaftaran Pasang Baru */}
      {config.showLeadForm && (
        <section id="daftar" className="max-w-6xl mx-auto px-6 py-16 w-full">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-5 space-y-4">
              <h2 className="text-2xl font-bold tracking-tight text-slate-900">
                Ajukan Pemasangan Baru (PSB)
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Isi alamat dan nomor WhatsApp Anda. Tim lapangan kami akan memeriksa ketersediaan port ODP terdekat di area {config.coverageArea}.
              </p>
              <div className="space-y-2 pt-2 text-xs text-slate-600">
                <div className="flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-sky-600 shrink-0" />
                  <span>{config.officeAddress}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Phone className="w-4 h-4 text-sky-600 shrink-0" />
                  <span>WhatsApp Layanan: {config.whatsappNumber}</span>
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
              {submittedMsg && (
                <div className="mb-4 p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-lg">
                  {submittedMsg}
                </div>
              )}

              <form onSubmit={(e) => void handleSubmitRegistration(e)} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Nama Lengkap
                    </label>
                    <input
                      type="text"
                      required
                      value={prospectName}
                      onChange={(e) => setProspectName(e.target.value)}
                      placeholder="Contoh: Hendro Wijaya"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Nomor WhatsApp
                    </label>
                    <input
                      type="text"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="0812-xxxx-xxxx"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Alamat / RT-RW
                    </label>
                    <input
                      type="text"
                      required
                      value={area}
                      onChange={(e) => setArea(e.target.value)}
                      placeholder="Contoh: RT 02 / RW 05 Jl. Melati"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Pilihan Paket
                    </label>
                    <select
                      value={packageId}
                      onChange={(e) => setPackageId(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
                    >
                      {activePackages.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({formatRupiah(p.monthlyPrice)}/bln)
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Catatan Lokasi (Opsional)
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Patokan rumah atau jam survey yang diinginkan"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2.5 text-sm font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  {submitting ? 'Mengirim Pengajuan...' : 'Kirim Permohonan Pemasangan'}
                </button>
              </form>
            </div>
          </div>
        </section>
      )}

      {/* Footer */}
      <footer className="mt-auto border-t border-slate-200 bg-slate-50">
        <div className="max-w-6xl mx-auto px-6 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-500">
          <div>
            <span className="font-semibold text-slate-800">{config.brandName}</span> ·{' '}
            <span>{config.officeAddress}</span>
          </div>
          <div className="flex items-center gap-4">
            <span>Layanan: {config.whatsappNumber}</span>
            <button
              type="button"
              onClick={isAuthenticated && onBackToDashboard ? onBackToDashboard : onOpenLogin}
              className="font-semibold text-sky-700 hover:underline whitespace-nowrap"
            >
              {isAuthenticated ? 'Dashboard Operasional' : 'Portal Admin & Pelanggan'}
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
