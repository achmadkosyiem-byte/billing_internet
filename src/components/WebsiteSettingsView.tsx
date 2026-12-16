import React, { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, Globe, Save } from 'lucide-react';
import { updateWebsiteConfig } from '../services/firestoreService';
import type { WebsiteConfig } from '../types';

interface WebsiteSettingsViewProps {
  uid: string;
  config: WebsiteConfig;
  onPreviewWebsite: () => void;
}

export const WebsiteSettingsView: React.FC<WebsiteSettingsViewProps> = ({
  uid,
  config,
  onPreviewWebsite,
}) => {
  const [brandName, setBrandName] = useState(config.brandName);
  const [heroTitle, setHeroTitle] = useState(config.heroTitle);
  const [heroSubtitle, setHeroSubtitle] = useState(config.heroSubtitle);
  const [promoBanner, setPromoBanner] = useState(config.promoBanner);
  const [whatsappNumber, setWhatsappNumber] = useState(config.whatsappNumber);
  const [officeAddress, setOfficeAddress] = useState(config.officeAddress);
  const [coverageArea, setCoverageArea] = useState(config.coverageArea);
  const [showPackages, setShowPackages] = useState(config.showPackages);
  const [showHotspotPromo, setShowHotspotPromo] = useState(config.showHotspotPromo);
  const [showLeadForm, setShowLeadForm] = useState(config.showLeadForm);

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);

  useEffect(() => {
    if (isDirty) return;
    setBrandName(config.brandName);
    setHeroTitle(config.heroTitle);
    setHeroSubtitle(config.heroSubtitle);
    setPromoBanner(config.promoBanner);
    setWhatsappNumber(config.whatsappNumber);
    setOfficeAddress(config.officeAddress);
    setCoverageArea(config.coverageArea);
    setShowPackages(config.showPackages);
    setShowHotspotPromo(config.showHotspotPromo);
    setShowLeadForm(config.showLeadForm);
  }, [config, isDirty]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(null);
    try {
      await updateWebsiteConfig(uid, {
        brandName,
        heroTitle,
        heroSubtitle,
        promoBanner,
        whatsappNumber,
        officeAddress,
        coverageArea,
        showPackages,
        showHotspotPromo,
        showLeadForm,
      });
      setIsDirty(false);
      setSavedNotice('Pengaturan halaman website depan berhasil disimpan dan langsung aktif.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Globe className="w-4 h-4 text-sky-600 shrink-0" />
          <span>Konten Website Depan</span>
        </div>
        <button
          type="button"
          onClick={onPreviewWebsite}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-sky-700 bg-sky-50 border border-sky-200 rounded-lg hover:bg-sky-100 transition-colors whitespace-nowrap shrink-0"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          Pratinjau Website Depan
        </button>
      </div>

      {savedNotice && (
        <div className="flex items-center gap-2 p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-lg">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{savedNotice}</span>
        </div>
      )}

      <form onSubmit={(e) => void handleSave(e)} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <h2 className="text-base font-semibold text-slate-900">Identitas &amp; Konten Hero</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nama Brand RT-RW Net
              </label>
              <input
                type="text"
                required
                value={brandName}
                onChange={(e) => {
                  setBrandName(e.target.value);
                  setIsDirty(true);
                }}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Area Cakupan Layanan
              </label>
              <input
                type="text"
                required
                value={coverageArea}
                onChange={(e) => {
                  setCoverageArea(e.target.value);
                  setIsDirty(true);
                }}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Banner Pengumuman / Promo Atas (kosongkan untuk menyembunyikan)
            </label>
            <input
              type="text"
              value={promoBanner}
              onChange={(e) => {
                setPromoBanner(e.target.value);
                setIsDirty(true);
              }}
              placeholder="Contoh: Gratis biaya survey lokasi untuk warga RW 05"
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Judul Utama Hero
            </label>
            <input
              type="text"
              required
              value={heroTitle}
              onChange={(e) => {
                setHeroTitle(e.target.value);
                setIsDirty(true);
              }}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Deskripsi / Subjudul Hero
            </label>
            <textarea
              rows={3}
              required
              value={heroSubtitle}
              onChange={(e) => {
                setHeroSubtitle(e.target.value);
                setIsDirty(true);
              }}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nomor WhatsApp Layanan / PSB
              </label>
              <input
                type="text"
                required
                value={whatsappNumber}
                onChange={(e) => {
                  setWhatsappNumber(e.target.value);
                  setIsDirty(true);
                }}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Alamat Kantor / NOC
              </label>
              <input
                type="text"
                required
                value={officeAddress}
                onChange={(e) => {
                  setOfficeAddress(e.target.value);
                  setIsDirty(true);
                }}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
              />
            </div>
          </div>
        </div>

        <div className="lg:col-span-4 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">Bagian yang Ditampilkan</h2>

            <label className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-50">
              <input
                type="checkbox"
                checked={showPackages}
                onChange={(e) => {
                  setShowPackages(e.target.checked);
                  setIsDirty(true);
                }}
                className="mt-0.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
              />
              <div>
                <div className="text-xs font-semibold text-slate-900">Daftar Paket Fiber Bulanan</div>
                <div className="text-xs text-slate-500">Menampilkan tarif dan kecepatan paket aktif</div>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-50">
              <input
                type="checkbox"
                checked={showHotspotPromo}
                onChange={(e) => {
                  setShowHotspotPromo(e.target.checked);
                  setIsDirty(true);
                }}
                className="mt-0.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
              />
              <div>
                <div className="text-xs font-semibold text-slate-900">Info Voucher Hotspot Warga</div>
                <div className="text-xs text-slate-500">Menampilkan paket voucher 3 jam, harian, mingguan</div>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-50">
              <input
                type="checkbox"
                checked={showLeadForm}
                onChange={(e) => {
                  setShowLeadForm(e.target.checked);
                  setIsDirty(true);
                }}
                className="mt-0.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
              />
              <div>
                <div className="text-xs font-semibold text-slate-900">Formulir Daftar Pasang Baru</div>
                <div className="text-xs text-slate-500">Pengunjung dapat daftar PSB langsung ke menu Sales</div>
              </div>
            </label>

            <button
              type="submit"
              disabled={saving}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Menyimpan...' : 'Simpan Pengaturan Website'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
