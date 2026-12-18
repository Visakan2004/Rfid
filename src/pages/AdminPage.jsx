import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  Edit3,
  FolderPlus,
  KeyRound,
  Layers,
  LayoutGrid,
  List,
  Package,
  Palette,
  Plus,
  Radio,
  RotateCcw,
  Search,
  Shield,
  Shirt,
  Tag,
  Trash2,
  Unlink,
  Upload,
  Zap,
} from 'lucide-react';
import { apiRequest, buildQuery } from '../api/client.js';
import { useFilters } from '../context/FilterContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import {
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  Drawer,
  ErrorState,
  FormField,
  INPUT_CLASS,
  KpiCard,
  LoadingState,
  Modal,
  PageHeader,
  SectionTabs,
  StatusBadge,
} from '../components/ui.jsx';
import DressDetailDrawer from '../components/DressDetailDrawer.jsx';
import RfidScanModal from '../components/RfidScanModal.jsx';
import SimulationStudioPanel from '../components/SimulationStudioPanel.jsx';
import {
  COLOUR_PALETTE,
  DEPARTMENT_LABELS,
  DEPARTMENT_SHORT_LABELS,
  KIDS_DEMOGRAPHICS,
  MAIN_DEPARTMENTS,
  formatInrPrice,
  getColourSwatch,
  getDepartmentSizes,
  getMainDepartment,
  groupCategoriesForDropdown,
} from '../utils/catalogueTaxonomy.js';

const STOCK_BADGE = {
  in_stock: { status: 'online', label: 'In Stock' },
  low_stock: { status: 'warning', label: 'Low Stock' },
  out_of_stock: { status: 'offline', label: 'Out of Stock' },
  discontinued: { status: 'inactive', label: 'Discontinued' },
};

const PRICE_RANGE_OPTIONS = [
  { key: '', label: 'All Prices (₹)', min: '', max: '' },
  { key: 'under_1000', label: 'Under ₹1,000', min: '', max: '999' },
  { key: '1000_2500', label: '₹1,000 – ₹2,500', min: '1000', max: '2500' },
  { key: '2500_5000', label: '₹2,500 – ₹5,000', min: '2500', max: '5000' },
  { key: '5000_15000', label: '₹5,000 – ₹15,000', min: '5000', max: '15000' },
  { key: 'above_15000', label: 'Above ₹15,000', min: '15001', max: '' },
];

const CATALOG_PAGE_SIZE = 24;

function resolveSafeProductImage(item) {
  const url = item?.image_url;
  if (!url) return null;
  if (item?.department === 'men' && (url.includes('/images/dresses/') || url.includes('/wmn-'))) return null;
  if (item?.department === 'women' && url.includes('/men-')) return null;
  return url;
}

export default function AdminPage({ mode = 'users', defaultDepartment = '' }) {
  const { filters, updateFilter, catalog, refreshCatalog } = useFilters();
  const toast = useToast();

  const [users, setUsers] = useState([]);
  const [rolesData, setRolesData] = useState({ roles: [], permissions: [] });
  const [stores, setStores] = useState([]);
  const [zones, setZones] = useState([]);
  const [dresses, setDresses] = useState([]);
  const [categoriesList, setCategoriesList] = useState([]);
  const [auditLogs, setAuditLogs] = useState({ items: [], total: 0, page: 1, totalPages: 1 });
  const [dqData, setDqData] = useState(null);
  const [backups, setBackups] = useState([]);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [validatingBackupId, setValidatingBackupId] = useState(null);
  const [confirmValidateBackup, setConfirmValidateBackup] = useState(null);
  const [restoreValidationResult, setRestoreValidationResult] = useState(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  // Product catalog filters & view mode
  const [deptTab, setDeptTab] = useState(getMainDepartment(defaultDepartment || filters.department || '') || '');
  const [demographicFilter, setDemographicFilter] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [categorySearch, setCategorySearch] = useState('');
  const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
  const [subcatFilter, setSubcatFilter] = useState('');
  const [colorFilter, setColorFilter] = useState('');
  const [sizeFilter, setSizeFilter] = useState('');
  const [fabricFilter, setFabricFilter] = useState('');
  const [priceRange, setPriceRange] = useState('');
  const [stockFilter, setStockFilter] = useState('');
  const [rfidFilter, setRfidFilter] = useState('');
  const [viewMode, setViewMode] = useState('table');
  const [catalogSummary, setCatalogSummary] = useState({
    totalStyles: 0,
    curatedTotal: 0,
    menCount: 0,
    womenCount: 0,
    kidsCount: 0,
    totalVariants: 0,
    rfidTaggedGarments: 0,
    taggedProducts: 0,
    totalCategories: 0,
    availableColors: 0,
  });
  const [catalogMeta, setCatalogMeta] = useState({ total: 0, page: 1, totalPages: 1 });
  const [attrOptions, setAttrOptions] = useState({ subcategories: [], colors: [], sizes: [], fabrics: [], categories: [] });

  useEffect(() => {
    setDeptTab(defaultDepartment || filters.department || '');
    setCatFilter('');
    setSubcatFilter('');
    setSizeFilter('');
    setPage(1);
  }, [defaultDepartment, filters.department, mode]);

  // User modals
  const [userModal, setUserModal] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [savingUser, setSavingUser] = useState(false);
  const [userForm, setUserForm] = useState({
    username: '',
    email: '',
    full_name: '',
    password: '',
    role_id: 2,
    assigned_store_id: '',
    status: 'active',
  });
  const [pwModalUser, setPwModalUser] = useState(null);
  const [adminNewPw, setAdminNewPw] = useState('');

  // Store & Zone modals
  const [storeModal, setStoreModal] = useState(false);
  const [storeForm, setStoreForm] = useState({ code: '', name: '', address: '', city: '', country: 'USA', timezone: 'UTC' });
  const [zoneModal, setZoneModal] = useState(false);
  const [zoneForm, setZoneForm] = useState({ store_id: '', code: '', name: '', zone_type: 'display', description: '' });

  // Category modal
  const [catModal, setCatModal] = useState(false);
  const [editingCat, setEditingCat] = useState(null);
  const [catForm, setCatForm] = useState({ department: 'men', name: '', description: '', sort_order: 100, is_active: true });

  // Product CSV import modal
  const [importModal, setImportModal] = useState(false);
  const [importCsv, setImportCsv] = useState(
    'sku,name,department,category,subcategory,brand,material,available_sizes,size,color,unit_price,stock_status\nMEN-SHT-901,Royal Poplin Shirt,men,Shirts,Formal Shirt,Savile & Co.,Egyptian Cotton,"S, M, L, XL",M,Sky Blue,140,in_stock'
  );
  const [importingCsv, setImportingCsv] = useState(false);

  // Product modal, detail drawer & confirm archive
  const [dressModal, setDressModal] = useState(false);
  const [editingDress, setEditingDress] = useState(null);
  const [savingDress, setSavingDress] = useState(false);
  const [confirmArchiveDress, setConfirmArchiveDress] = useState(null);
  const [confirmUnassignHardware, setConfirmUnassignHardware] = useState(null);
  const [selectedProductId, setSelectedProductId] = useState(null);
  const [hwScanModal, setHwScanModal] = useState({ open: false, mode: 'identify', intent: null, product: null });
  const [dressForm, setDressForm] = useState({
    sku: '',
    name: '',
    department: 'women',
    category_id: '',
    subcategory: '',
    garment_type: '',
    style: 'Contemporary',
    pattern: 'Solid',
    barcode: '',
    brand: 'StyleHub Studio',
    material: '',
    available_sizes: 'XS, S, M, L, XL, XXL, XXXL',
    size: 'M',
    color: 'Navy',
    stock_status: 'in_stock',
    store_id: '',
    default_zone_id: '',
    unit_price: 1499,
    mrp_inr: 1790,
    tag_epc: '',
    is_active: true,
    description: '',
  });

  // Simulation controls
  const [simCount, setSimCount] = useState(10);
  const [simBusy, setSimBusy] = useState(false);
  const [confirmClearSim, setConfirmClearSim] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (mode === 'users') {
        const [uRes, rRes] = await Promise.all([
          apiRequest(`/api/admin/users${buildQuery({ search })}`),
          apiRequest('/api/admin/roles').catch(() => ({ roles: [] })),
        ]);
        setUsers(uRes.items || []);
        setRolesData(rRes);
      } else if (mode === 'roles') {
        const rRes = await apiRequest('/api/admin/roles');
        setRolesData(rRes);
      } else if (mode === 'stores') {
        const [sRes, zRes] = await Promise.all([
          apiRequest('/api/catalog/stores'),
          apiRequest('/api/catalog/zones'),
        ]);
        setStores(sRes.items || []);
        setZones(zRes.items || []);
      } else if (mode === 'products') {
        const pr = PRICE_RANGE_OPTIONS.find((p) => p.key === priceRange) || PRICE_RANGE_OPTIONS[0];
        const activeDemographic = deptTab === 'kids' ? demographicFilter : '';
        const [pRes, cRes, aRes] = await Promise.all([
          apiRequest(`/api/catalog/products${buildQuery({
            search,
            department: deptTab,
            demographic: activeDemographic,
            categoryIds: catFilter,
            subcategory: subcatFilter,
            color: colorFilter,
            size: sizeFilter,
            fabric: fabricFilter,
            minPrice: pr.min,
            maxPrice: pr.max,
            stockStatus: stockFilter,
            rfidStatus: rfidFilter,
            page,
            pageSize: CATALOG_PAGE_SIZE,
          })}`),
          apiRequest('/api/catalog/categories').catch(() => ({ items: [] })),
          apiRequest(`/api/catalog/attributes${buildQuery({ department: deptTab, demographic: activeDemographic, categoryIds: catFilter })}`).catch(() => ({})),
        ]);
        setDresses(pRes.items || []);
        setCatalogSummary(pRes.summary || {
          totalStyles: (pRes.items || []).length,
          curatedTotal: 0,
          menCount: 0,
          womenCount: 0,
          kidsCount: 0,
          totalVariants: 0,
          rfidTaggedGarments: 0,
          taggedProducts: 0,
          totalCategories: 0,
          availableColors: 0,
        });
        setCatalogMeta({
          total: Number(pRes.total || 0),
          page: Number(pRes.page || 1),
          totalPages: Number(pRes.totalPages || 1),
        });
        setCategoriesList(cRes.items || []);
        setAttrOptions({
          subcategories: aRes.subcategories || [],
          colors: aRes.colors || [],
          sizes: aRes.sizes || [],
          fabrics: aRes.fabrics || [],
          categories: aRes.categories || [],
        });
      } else if (mode === 'categories') {
        const cRes = await apiRequest(`/api/catalog/categories${buildQuery({ department: deptTab, includeInactive: 'true' })}`);
        setCategoriesList(cRes.items || []);
      } else if (mode === 'audit-logs') {
        const aRes = await apiRequest(`/api/admin/audit-logs${buildQuery({ search, page, pageSize: 25 })}`);
        setAuditLogs(aRes);
      } else if (mode === 'data-quality' || mode === 'simulation') {
        const dqRes = await apiRequest('/api/rfid/data-quality');
        setDqData(dqRes);
      } else if (mode === 'backups') {
        const bRes = await apiRequest('/api/admin/backups');
        setBackups(bRes.items || []);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [mode, search, page, deptTab, demographicFilter, catFilter, subcatFilter, colorFilter, sizeFilter, fabricFilter, priceRange, stockFilter, rfidFilter]);

  useEffect(() => {
    setPage(1);
  }, [mode, search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function saveUser(e) {
    e.preventDefault();
    setSavingUser(true);
    try {
      const payload = {
        ...userForm,
        role_id: Number(userForm.role_id),
        assigned_store_id: userForm.assigned_store_id ? Number(userForm.assigned_store_id) : null,
      };
      if (editingUser) {
        await apiRequest(`/api/admin/users/${editingUser.id}`, { method: 'PUT', body: payload });
        toast.success('User updated', `${userForm.full_name} account saved.`);
      } else {
        await apiRequest('/api/admin/users', { method: 'POST', body: payload });
        toast.success('User created', `${userForm.email} added to platform.`);
      }
      setUserModal(false);
      loadData();
    } catch (err) {
      toast.error('User save failed', err.message);
    } finally {
      setSavingUser(false);
    }
  }

  async function resetUserPassword(e) {
    e.preventDefault();
    try {
      await apiRequest(`/api/admin/users/${pwModalUser.id}/reset-password`, {
        method: 'POST',
        body: { newPassword: adminNewPw },
      });
      setPwModalUser(null);
      setAdminNewPw('');
      toast.success('Password reset', 'User password updated and existing sessions revoked.');
    } catch (err) {
      toast.error('Password reset failed', err.message);
    }
  }

  async function toggleRolePermission(role, permId) {
    const has = role.permissionIds.includes(permId);
    const nextIds = has
      ? role.permissionIds.filter((id) => id !== permId)
      : [...role.permissionIds, permId];
    try {
      await apiRequest(`/api/admin/roles/${role.id}/permissions`, {
        method: 'PUT',
        body: { permissionIds: nextIds },
      });
      toast.success('Permissions updated', `${role.name} role permissions saved.`);
      loadData();
    } catch (err) {
      toast.error('Permission update failed', err.message);
    }
  }

  async function saveStore(e) {
    e.preventDefault();
    try {
      await apiRequest('/api/catalog/stores', { method: 'POST', body: storeForm });
      setStoreModal(false);
      toast.success('Store updated', `${storeForm.name} saved.`);
      refreshCatalog();
      loadData();
    } catch (err) {
      toast.error('Create store failed', err.message);
    }
  }

  async function saveZone(e) {
    e.preventDefault();
    try {
      const targetStoreId = Number(zoneForm.store_id || catalog.stores[0]?.id || stores[0]?.id || 1);
      await apiRequest('/api/catalog/zones', {
        method: 'POST',
        body: { ...zoneForm, store_id: targetStoreId },
      });
      setZoneModal(false);
      toast.success('Zone created', `${zoneForm.name} added to store layout.`);
      refreshCatalog();
      loadData();
    } catch (err) {
      toast.error('Create zone failed', err.message);
    }
  }

  function openEditProduct(d) {
    const sellingInr = Math.round(Number(d.effective_price_inr || d.selling_price_inr || d.price_inr || d.unit_price || 0));
    const mrpInr = Math.round(Number(d.mrp_inr && d.mrp_inr >= sellingInr ? d.mrp_inr : sellingInr));
    setEditingDress(d);
    setDressForm({
      sku: d.sku,
      name: d.name,
      department: d.department || 'women',
      category_id: d.category_id ? String(d.category_id) : '',
      subcategory: d.subcategory || d.dress_type || '',
      garment_type: d.garment_type || d.subcategory || d.dress_type || '',
      style: d.style || 'Contemporary',
      pattern: d.pattern || 'Solid',
      barcode: d.barcode || '',
      brand: d.brand || 'StyleHub Studio',
      material: d.fabric_display || d.fabric || d.material || '',
      available_sizes: d.available_sizes || d.size || d.dress_size || getDepartmentSizes(d.department || 'women').join(', '),
      size: d.size || d.dress_size || getDepartmentSizes(d.department || 'women')[0] || 'M',
      color: d.color || d.dress_color || 'Navy',
      stock_status: d.stock_status || 'in_stock',
      store_id: d.store_id ? String(d.store_id) : '',
      default_zone_id: d.default_zone_id ? String(d.default_zone_id) : '',
      unit_price: sellingInr,
      mrp_inr: mrpInr,
      tag_epc: '',
      is_active: Boolean(d.is_active),
      description: d.description || '',
    });
    setDressModal(true);
  }

  async function startHardwareScan(scanMode, targetProduct = null) {
    try {
      const res = await apiRequest('/api/rfid/hardware/scan-intent', {
        method: 'POST',
        body: {
          mode: scanMode,
          productId: scanMode === 'register' ? targetProduct?.id : null,
          ttlSec: 120,
        },
      });
      setHwScanModal({
        open: true,
        mode: scanMode,
        intent: res.intent,
        product: targetProduct,
      });
    } catch (err) {
      toast.error('RFID scan failed', err.message);
    }
  }

  async function saveDress(e, assignHardwareTag = false) {
    if (e?.preventDefault) e.preventDefault();
    if (savingDress) return;
    const formEl = e?.currentTarget?.form || (e?.currentTarget?.tagName === 'FORM' ? e.currentTarget : null);
    if (formEl && typeof formEl.reportValidity === 'function' && !formEl.reportValidity()) {
      console.warn('[StyleHub Product] HTML form validation blocked submission.');
      toast.error('Missing required fields', 'Please fill in SKU, Product Name, and Colour before saving.');
      return;
    }
    setSavingDress(true);
    try {
      const parsedPrice = Number(dressForm.unit_price || 0);
      const priceVal = Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : 0;
      const parsedMrp = Number(dressForm.mrp_inr || 0);
      const mrpVal = Number.isFinite(parsedMrp) && parsedMrp > 0 ? parsedMrp : Math.ceil((priceVal * 1.15) / 10) * 10;
      const parsedCatId = dressForm.category_id ? Number(dressForm.category_id) : null;
      const parsedStoreId = dressForm.store_id ? Number(dressForm.store_id) : (catalog.stores[0]?.id || 1);
      const parsedZoneId = dressForm.default_zone_id ? Number(dressForm.default_zone_id) : null;
      const payload = {
        sku: String(dressForm.sku || '').trim(),
        name: String(dressForm.name || '').trim(),
        department: dressForm.department || 'women',
        category_id: Number.isInteger(parsedCatId) && parsedCatId > 0 ? parsedCatId : null,
        subcategory: dressForm.subcategory || '',
        garment_type: dressForm.garment_type || dressForm.subcategory || '',
        style: dressForm.style || 'Contemporary',
        pattern: dressForm.pattern || 'Solid',
        barcode: dressForm.barcode?.trim() ? dressForm.barcode.trim() : undefined,
        brand: dressForm.brand || 'StyleHub Studio',
        material: dressForm.material || '',
        fabric: dressForm.material || '',
        available_sizes: dressForm.available_sizes || '',
        size: dressForm.size || '',
        color: dressForm.color || '',
        stock_status: dressForm.stock_status || 'in_stock',
        store_id: Number.isInteger(parsedStoreId) && parsedStoreId > 0 ? parsedStoreId : 1,
        default_zone_id: Number.isInteger(parsedZoneId) && parsedZoneId > 0 ? parsedZoneId : null,
        unit_price: priceVal,
        selling_price_inr: priceVal,
        price_inr: priceVal,
        mrp_inr: mrpVal,
        currency: 'INR',
        tag_epc: dressForm.tag_epc?.trim() ? dressForm.tag_epc.trim() : undefined,
        is_active: Boolean(dressForm.is_active),
        description: dressForm.description || '',
      };

      console.info('[StyleHub Product] Submitting product payload:', {
        mode: editingDress ? 'update' : 'create',
        assignHardwareTag,
        sku: payload.sku,
        name: payload.name,
        department: payload.department,
        category_id: payload.category_id,
        selling_price_inr: payload.selling_price_inr,
      });

      let savedProduct = null;
      if (editingDress) {
        const res = await apiRequest(`/api/catalog/products/${editingDress.id}`, { method: 'PUT', body: payload });
        savedProduct = res.product || editingDress;
        console.info('[StyleHub Product] Update API response:', { id: savedProduct?.id, sku: savedProduct?.sku });
        toast.success('Product updated', `${payload.name} saved.`);
      } else {
        const res = await apiRequest('/api/catalog/products', { method: 'POST', body: payload });
        savedProduct = res.product;
        console.info('[StyleHub Product] Create API response:', { id: savedProduct?.id, sku: savedProduct?.sku });
        toast.success('Product added', `${payload.name} added to StyleHub catalogue.`);
      }

      setDressModal(false);
      const savedMainDept = getMainDepartment(savedProduct?.department || payload.department);
      if (deptTab && savedMainDept && deptTab !== savedMainDept) {
        setDeptTab(savedMainDept);
      }
      setPage(1);
      refreshCatalog();
      await loadData();
      if (assignHardwareTag && savedProduct?.id) {
        console.info('[StyleHub Product] Starting hardware RFID register intent for product:', savedProduct.id);
        await startHardwareScan('register', savedProduct);
      }
    } catch (err) {
      const detailMsg = Array.isArray(err.details) && err.details.length
        ? ` (${err.details.map((i) => `${i.path || 'field'}: ${i.message}`).join('; ')})`
        : '';
      console.error('[StyleHub Product] Save failed:', err.status, err.code, err.message, err.details);
      toast.error('Product save failed', `${err.message}${detailMsg}`);
    } finally {
      setSavingDress(false);
    }
  }

  async function saveCategory(e) {
    e.preventDefault();
    try {
      const payload = {
        department: catForm.department,
        name: catForm.name,
        description: catForm.description,
        sort_order: Number(catForm.sort_order || 100),
        is_active: Boolean(catForm.is_active),
      };
      if (editingCat) {
        await apiRequest(`/api/catalog/categories/${editingCat.id}`, { method: 'PUT', body: payload });
        toast.success('Category updated', `${catForm.name} saved.`);
      } else {
        await apiRequest('/api/catalog/categories', { method: 'POST', body: payload });
        toast.success('Category created', `${catForm.name} added to ${DEPARTMENT_LABELS[catForm.department] || catForm.department}.`);
      }
      setCatModal(false);
      refreshCatalog();
      loadData();
    } catch (err) {
      toast.error('Category save failed', err.message);
    }
  }

  async function exportCatalogCsv() {
    try {
      const res = await apiRequest(`/api/catalog/products/export${buildQuery({ department: deptTab })}`, { rawResponse: true });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fashion_catalog_${deptTab || 'all'}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Catalog exported', 'Fashion product CSV downloaded.');
    } catch (err) {
      toast.error('Export failed', err.message);
    }
  }

  async function importCatalogCsv(e) {
    e.preventDefault();
    setImportingCsv(true);
    try {
      const res = await apiRequest('/api/catalog/products/import', { method: 'POST', body: { csv: importCsv } });
      toast.success('Import completed', `Created ${res.created}, updated ${res.updated}${res.errors?.length ? ` (${res.errors.length} skipped)` : ''}.`);
      setImportModal(false);
      refreshCatalog();
      loadData();
    } catch (err) {
      toast.error('Import failed', err.message);
    } finally {
      setImportingCsv(false);
    }
  }

  async function confirmArchive() {
    if (!confirmArchiveDress) return;
    try {
      await apiRequest(`/api/catalog/products/${confirmArchiveDress.id}`, { method: 'DELETE' });
      toast.success('Product archived', `${confirmArchiveDress.name} archived from active catalog.`);
      setConfirmArchiveDress(null);
      refreshCatalog();
      loadData();
    } catch (err) {
      toast.error('Archive failed', err.message);
    }
  }

  async function confirmUnassign() {
    if (!confirmUnassignHardware) return;
    try {
      await apiRequest(`/api/rfid/hardware/uids/product/${confirmUnassignHardware.id}`, { method: 'DELETE' });
      toast.success('RFID Unassigned', `Hardware RFID UID retired from ${confirmUnassignHardware.name}.`);
      setConfirmUnassignHardware(null);
      refreshCatalog();
      loadData();
    } catch (err) {
      toast.error('Unassign failed', err.message);
    }
  }

  async function uploadDressImage(dressId, file) {
    if (!file) return;
    const fd = new FormData();
    fd.append('image', file);
    try {
      await apiRequest(`/api/catalog/products/${dressId}/image`, { method: 'POST', body: fd });
      toast.success('Product image uploaded', 'Thumbnail updated.');
      loadData();
    } catch (err) {
      toast.error('Upload failed', err.message);
    }
  }

  function openDressHistory(id) {
    setSelectedProductId(id);
  }

  async function runSimulationBatch() {
    setSimBusy(true);
    try {
      const res = await apiRequest('/api/rfid/simulate', { method: 'POST', body: { count: Number(simCount) } });
      toast.success('Simulation completed', `Processed ${res.processed} fashion RFID events.`);
      loadData();
    } catch (err) {
      toast.error('Simulation failed', err.message);
    } finally {
      setSimBusy(false);
    }
  }

  async function clearSimulatedTelemetry() {
    try {
      const res = await apiRequest('/api/rfid/simulated', { method: 'DELETE' });
      toast.success('Simulated data cleared', `Removed ${res.deletedEvents} simulated events and ${res.deletedSessions} sessions.`);
      setConfirmClearSim(false);
      loadData();
    } catch (err) {
      toast.error('Clear failed', err.message);
    }
  }

  async function handleCreateBackup() {
    setCreatingBackup(true);
    try {
      const res = await apiRequest('/api/admin/backups', { method: 'POST' });
      toast.success('Backup created', `${res.backup?.file_name || 'SQLite backup'} stored in backups bucket.`);
      loadData();
    } catch (err) {
      toast.error('Backup failed', err.message);
    } finally {
      setCreatingBackup(false);
    }
  }

  async function handleDownloadBackup(b) {
    try {
      const res = await apiRequest(`/api/admin/backups/${b.id}/download`, { rawResponse: true });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = b.file_name || `stylehub_backup_${b.id}.sqlite`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Backup downloaded', b.file_name);
    } catch (err) {
      toast.error('Backup download failed', err.message);
    }
  }

  async function handleValidateRestore() {
    if (!confirmValidateBackup) return;
    const target = confirmValidateBackup;
    setConfirmValidateBackup(null);
    setValidatingBackupId(target.id);
    try {
      const res = await apiRequest(`/api/admin/backups/${target.id}/restore-validate`, { method: 'POST' });
      setRestoreValidationResult(res);
      toast.success('Backup integrity verified', `${res.fileName} passed PRAGMA integrity_check.`);
    } catch (err) {
      toast.error('Restore validation failed', err.message);
    } finally {
      setValidatingBackupId(null);
    }
  }

  const pageMeta = {
    users: { title: 'User Management', subtitle: 'Manage enterprise user accounts, store scoping, and account status.' },
    roles: { title: 'Roles and Permissions', subtitle: 'Configure granular capabilities across platform roles.' },
    stores: { title: 'Store & Zone Setup', subtitle: 'Manage StyleHub Fashion Store and interior store zones.' },
    products: {
      title: deptTab === 'men' ? "Men's Wear Catalog" : deptTab === 'women' ? "Women's Wear Catalog" : deptTab === 'kids' ? "Kids' Wear Catalog" : 'Curated Retail Catalogue',
      subtitle: 'Curated 450-product retail assortment across Men’s Wear, Women’s Wear, and Kids’ Wear (preserving Boys, Girls & Baby demographics internally).',
    },
    categories: { title: 'Product Categories', subtitle: "Configure Men's Wear, Women's Wear, and Kids' Wear merchandising categories." },
    'audit-logs': { title: 'Audit Logs', subtitle: 'Immutable ledger of authentication, configuration, and report actions.' },
    backups: { title: 'Database Backups', subtitle: 'Create, download, and validate SQLite snapshots stored in the private Supabase backups bucket.' },
    'data-quality': { title: 'Data Quality', subtitle: 'Monitor unmapped RFID tags, unknown readers, burst deduplication, and ingestion integrity.' },
    simulation: { title: 'Simulation Management', subtitle: "Generate or clear simulated fashion telemetry separately from live hardware data." },
  }[mode] || { title: 'Administration', subtitle: '' };

  const openCreateProduct = () => {
    const targetDept = deptTab === 'kids' ? (demographicFilter || 'boys') : (deptTab || 'women');
    const defaultCat = (categoriesList.length ? categoriesList : catalog.categories || []).find((c) => c.department === targetDept);
    const deptSizes = getDepartmentSizes(targetDept);
    setEditingDress(null);
    setDressForm({
      sku: '',
      name: '',
      department: targetDept,
      category_id: defaultCat?.id ? String(defaultCat.id) : '',
      subcategory: defaultCat?.name || '',
      garment_type: defaultCat?.name || '',
      style: 'Contemporary',
      pattern: 'Solid',
      barcode: '',
      brand: 'StyleHub Studio',
      material: 'Cotton Blend',
      available_sizes: deptSizes.join(', '),
      size: deptSizes[Math.min(2, deptSizes.length - 1)] || 'M',
      color: 'Navy',
      stock_status: 'in_stock',
      store_id: catalog.stores[0]?.id ? String(catalog.stores[0].id) : '',
      default_zone_id: '',
      unit_price: 1499,
      mrp_inr: 1790,
      tag_epc: '',
      is_active: true,
      description: '',
    });
    setDressModal(true);
  };

  const deptCatsForForm = (categoriesList.length ? categoriesList : catalog.categories || []).filter(
    (c) => c.department === dressForm.department
  );

  return (
    <div className="space-y-6">
      <SectionTabs section={['products', 'categories'].includes(mode) ? 'product_management' : 'administration'} />
      <PageHeader
        title={pageMeta.title}
        subtitle={pageMeta.subtitle}
        actions={
          <>
            {mode === 'users' && (
              <Button
                icon={Plus}
                onClick={() => {
                  setEditingUser(null);
                  setUserForm({
                    username: '',
                    email: '',
                    full_name: '',
                    password: '',
                    role_id: rolesData.roles[1]?.id || 2,
                    assigned_store_id: '',
                    status: 'active',
                  });
                  setUserModal(true);
                }}
              >
                Add User
              </Button>
            )}
            {mode === 'stores' && (
              <Button
                icon={Plus}
                onClick={() => {
                  setZoneForm({ store_id: stores[0]?.id || catalog.stores[0]?.id || 1, code: '', name: '', zone_type: 'display', description: '' });
                  setZoneModal(true);
                }}
              >
                Add Zone
              </Button>
            )}
            {mode === 'products' && (
              <>
                <Button variant="secondary" icon={Radio} onClick={() => startHardwareScan('identify')}>
                  Scan RFID Tag
                </Button>
                <Button variant="secondary" icon={Upload} onClick={() => setImportModal(true)}>
                  Import CSV
                </Button>
                <Button variant="secondary" icon={Download} onClick={exportCatalogCsv}>
                  Export CSV
                </Button>
                <Button icon={Plus} onClick={openCreateProduct}>
                  Add Product
                </Button>
              </>
            )}
            {mode === 'categories' && (
              <Button
                icon={FolderPlus}
                onClick={() => {
                  setEditingCat(null);
                  setCatForm({ department: deptTab || 'men', name: '', description: '', sort_order: 100, is_active: true });
                  setCatModal(true);
                }}
              >
                Add Category
              </Button>
            )}
            {mode === 'backups' && (
              <Button icon={Database} loading={creatingBackup} onClick={handleCreateBackup}>
                Create Backup
              </Button>
            )}
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={loadData} />}

      {mode === 'users' && (
        <Card>
          {loading ? <LoadingState message="Loading user directory..." /> : (
            <DataTable
              searchValue={search}
              onSearchChange={setSearch}
              searchPlaceholder="Search name, username, or email..."
              rows={users}
              columns={[
                { key: 'full_name', label: 'User', sortable: true, render: (u) => (
                  <div>
                    <span className="font-medium text-[#172033] block">{u.full_name}</span>
                    <span className="text-[11px] text-[#64748B]">{u.email}</span>
                  </div>
                )},
                { key: 'username', label: 'Username', defaultHidden: true, render: (u) => <span className="font-mono text-[12px]">{u.username}</span> },
                { key: 'role_name', label: 'Role', sortable: true, render: (u) => <StatusBadge status="info" label={u.role_name} /> },
                { key: 'assigned_store_name', label: 'Store Scope', render: (u) => u.assigned_store_name || 'StyleHub Fashion Store' },
                { key: 'status', label: 'Status', sortable: true, render: (u) => <StatusBadge status={u.status} /> },
                { key: 'last_login_at', label: 'Last Login', render: (u) => <span className="text-[12px] text-[#64748B]">{u.last_login_at ? u.last_login_at.slice(0, 19).replace('T', ' ') : 'Never'}</span> },
                {
                  key: 'actions',
                  label: 'Actions',
                  render: (u) => (
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Edit user"
                        onClick={() => {
                          setEditingUser(u);
                          setUserForm({
                            username: u.username,
                            email: u.email,
                            full_name: u.full_name,
                            password: '',
                            role_id: u.role_id,
                            assigned_store_id: u.assigned_store_id || '',
                            status: u.status,
                          });
                          setUserModal(true);
                        }}
                      >
                        <Edit3 className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Reset password"
                        onClick={() => {
                          setPwModalUser(u);
                          setAdminNewPw('');
                        }}
                      >
                        <KeyRound className="w-4 h-4 text-[#2563EB]" />
                      </Button>
                    </div>
                  ),
                },
              ]}
            />
          )}
        </Card>
      )}

      {mode === 'roles' && (
        <Card title="Permission Matrix" subtitle="Super Admin retains full platform access">
          {loading ? <LoadingState message="Loading role matrix..." /> : (
            <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl">
              <table className="w-full text-left border-collapse text-[13px]">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0]">
                    <th className="px-4 py-3 text-[12px] font-semibold text-[#64748B]">Permission</th>
                    {rolesData.roles.map((r) => (
                      <th key={r.id} className="px-4 py-3 text-center font-semibold text-[#172033]">
                        <div className="inline-flex items-center gap-1.5">
                          <Shield className="w-3.5 h-3.5 text-[#2563EB]" /> {r.name}
                        </div>
                        <div className="text-[11px] font-normal text-[#94A3B8]">{r.userCount} user(s)</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {rolesData.permissions.map((perm) => (
                    <tr key={perm.id} className="hover:bg-[#EFF6FF]/60 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-mono text-[12px] font-semibold text-[#172033]">{perm.code}</div>
                        <div className="text-[12px] text-[#64748B]">{perm.description}</div>
                      </td>
                      {rolesData.roles.map((r) => {
                        const checked = r.permissionIds.includes(perm.id);
                        const locked = r.slug === 'super_admin';
                        return (
                          <td key={r.id} className="px-4 py-3 text-center">
                            <input
                              type="checkbox"
                              aria-label={`${r.name} - ${perm.code}`}
                              checked={checked}
                              disabled={locked}
                              onChange={() => toggleRolePermission(r, perm.id)}
                              className="rounded border-[#CBD5E1] text-[#2563EB] focus:ring-[#2563EB] disabled:opacity-60"
                            />
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {mode === 'stores' && (
        <div className="space-y-6">
          <Card title="Store">
            {loading ? <LoadingState /> : (
              <DataTable
                enableColumnToggle={false}
                rows={stores}
                columns={[
                  { key: 'code', label: 'Code', render: (s) => <span className="font-mono text-[12px]">{s.code}</span> },
                  { key: 'name', label: 'Store Name', sortable: true, render: (s) => <span className="font-medium text-[#172033]">{s.name}</span> },
                  { key: 'city', label: 'City' },
                  { key: 'timezone', label: 'Timezone' },
                  { key: 'zone_count', label: 'Zones', align: 'right' },
                  { key: 'reader_count', label: 'Readers', align: 'right' },
                  { key: 'product_count', label: 'Products', align: 'right' },
                ]}
              />
            )}
          </Card>

          <Card title="Store Zones">
            <DataTable
              enableColumnToggle={false}
              rows={zones}
              columns={[
                { key: 'code', label: 'Code', render: (z) => <span className="font-mono text-[12px]">{z.code}</span> },
                { key: 'name', label: 'Zone Name', sortable: true, render: (z) => <span className="font-medium text-[#172033]">{z.name}</span> },
                { key: 'store_name', label: 'Store', sortable: true },
                { key: 'zone_type', label: 'Zone Type' },
              ]}
            />
          </Card>
        </div>
      )}

      {mode === 'categories' && (
        <Card
          title="Fashion Product Categories"
          subtitle="Organize Men's, Women's, and Kids' collections into clean merchandising categories"
          action={
            <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[12px]">
              {[
                { key: '', label: 'All Departments' },
                ...MAIN_DEPARTMENTS.map((d) => ({ key: d.value, label: d.label })),
              ].map((t) => (
                <button
                  key={t.key || 'all'}
                  type="button"
                  onClick={() => setDeptTab(t.key)}
                  className={`px-3 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                    deptTab === t.key ? 'bg-white text-[#2563EB] shadow-xs font-semibold' : 'text-[#64748B] hover:text-[#2563EB]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          }
        >
          {loading ? <LoadingState message="Loading categories..." /> : (
            <DataTable
              rows={categoriesList}
              columns={[
                {
                  key: 'department',
                  label: 'Department',
                  sortable: true,
                  render: (c) => {
                    const main = getMainDepartment(c.department);
                    const sub = main === 'kids' && c.department !== 'kids' ? ` (${DEPARTMENT_SHORT_LABELS[c.department] || c.department})` : '';
                    return (
                      <StatusBadge
                        status={main === 'men' ? 'info' : main === 'women' ? 'success' : 'warning'}
                        label={`${DEPARTMENT_LABELS[main] || main}${sub}`}
                      />
                    );
                  },
                },
                { key: 'name', label: 'Category Name', sortable: true, render: (c) => <span className="font-semibold text-[#172033]">{c.name}</span> },
                { key: 'slug', label: 'Slug', render: (c) => <span className="font-mono text-[12px] text-[#64748B]">{c.slug}</span> },
                { key: 'description', label: 'Description', render: (c) => <span className="text-[12px] text-[#64748B]">{c.description || '-'}</span> },
                { key: 'product_count', label: 'SKUs', align: 'right', sortable: true, render: (c) => <span className="font-semibold text-[#2563EB] tabular-nums">{c.product_count ?? 0}</span> },
                { key: 'is_active', label: 'Status', render: (c) => <StatusBadge status={c.is_active ? 'active' : 'inactive'} label={c.is_active ? 'Active' : 'Inactive'} /> },
                {
                  key: 'actions',
                  label: 'Actions',
                  render: (c) => (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Edit category"
                      onClick={() => {
                        setEditingCat(c);
                        setCatForm({
                          department: c.department || 'women',
                          name: c.name,
                          description: c.description || '',
                          sort_order: c.sort_order ?? 50,
                          is_active: Boolean(c.is_active),
                        });
                        setCatModal(true);
                      }}
                    >
                      <Edit3 className="w-4 h-4" />
                    </Button>
                  ),
                },
              ]}
            />
          )}
        </Card>
      )}

      {mode === 'products' && (() => {
        const groupedCats = groupCategoriesForDropdown(
          categoriesList.length ? categoriesList : catalog.categories || [],
          deptTab === 'kids' ? (demographicFilter || 'kids') : deptTab
        );
        const visibleGroupedCats = categorySearch.trim()
          ? groupedCats.filter((g) => g.label.toLowerCase().includes(categorySearch.trim().toLowerCase()))
          : groupedCats;
        const selectedGroup = groupedCats.find((g) => g.ids.join(',') === catFilter);
        const activeSizeDept = deptTab === 'kids' ? (demographicFilter || 'kids') : deptTab;

        return (
        <div className="space-y-4">
          {/* Curated 450-Product Summary KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiCard
              title="Total Curated Products"
              value={Number(catalogSummary.curatedTotal || catalogSummary.totalStyles || 0).toLocaleString()}
              subValue={`${Number(catalogSummary.taggedProducts || 0)} styles RFID-linked · ${Number(catalogSummary.rfidTaggedGarments || 0).toLocaleString()} EPCs`}
              icon={Shirt}
              hideComparison
            />
            <KpiCard
              title="Men's Products"
              value={Number(catalogSummary.menCount || 0).toLocaleString()}
              subValue="Men's Wear assortment"
              icon={Tag}
              hideComparison
            />
            <KpiCard
              title="Women's Products"
              value={Number(catalogSummary.womenCount || 0).toLocaleString()}
              subValue="Women's Wear assortment"
              icon={Layers}
              hideComparison
            />
            <KpiCard
              title="Kids' Products"
              value={Number(catalogSummary.kidsCount || 0).toLocaleString()}
              subValue="Boys, Girls & Baby combined"
              icon={Radio}
              hideComparison
            />
          </div>

          <Card
            title="StyleHub Curated Fashion Catalogue"
            subtitle="Clean 3-department Indian fashion assortment with grouped categories, colour swatches, INR pricing, and RFID tracking"
            action={
              <div className="flex flex-wrap items-center gap-2">
                {/* Strictly 3 Main Department Tabs + All */}
                <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[12px]">
                  {[
                    { key: '', label: 'All Departments' },
                    ...MAIN_DEPARTMENTS.map((d) => ({ key: d.value, label: d.label })),
                  ].map((t) => (
                    <button
                      key={t.key || 'all'}
                      type="button"
                      onClick={() => {
                        setDeptTab(t.key);
                        setDemographicFilter('');
                        setCatFilter('');
                        setCategorySearch('');
                        setSubcatFilter('');
                        setSizeFilter('');
                        setPage(1);
                        if (!defaultDepartment) updateFilter({ department: t.key });
                      }}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                        deptTab === t.key ? 'bg-[#2864DC] text-white shadow-xs font-semibold' : 'text-[#718096] hover:text-[#2864DC]'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5">
                  <button
                    type="button"
                    onClick={() => setViewMode('table')}
                    aria-label="Table view"
                    className={`p-1.5 rounded-md cursor-pointer ${viewMode === 'table' ? 'bg-white text-[#1E3A8A] shadow-xs' : 'text-[#64748B]'}`}
                  >
                    <List className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    aria-label="Grid view"
                    className={`p-1.5 rounded-md cursor-pointer ${viewMode === 'grid' ? 'bg-white text-[#1E3A8A] shadow-xs' : 'text-[#64748B]'}`}
                  >
                    <LayoutGrid className="w-4 h-4" />
                  </button>
                </div>
              </div>
            }
          >
            {/* Optional Kids' Wear Internal Demographic Sub-Filter */}
            {deptTab === 'kids' && (
              <div className="mb-3 pb-3 border-b border-[#F1F5F9] flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">Kids Sub-Filter:</span>
                <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[11.5px]">
                  {KIDS_DEMOGRAPHICS.map((kd) => (
                    <button
                      key={kd.value || 'all-kids'}
                      type="button"
                      onClick={() => {
                        setDemographicFilter(kd.value);
                        setCatFilter('');
                        setSizeFilter('');
                        setPage(1);
                      }}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                        demographicFilter === kd.value ? 'bg-[#2864DC] text-white font-semibold' : 'text-[#718096] hover:text-[#2864DC]'
                      }`}
                    >
                      {kd.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Clean Searchable Category + Attribute Filters (No 35-chip wall!) */}
            <div className="flex flex-wrap items-center gap-2 mb-4 pb-3 border-b border-[#F1F5F9]">
              {/* One Searchable Category Dropdown */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setCategoryMenuOpen((v) => !v)}
                  className="h-8 px-2.5 text-[12px] font-medium bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-[#E2E8F0] rounded-lg text-[#172033] inline-flex items-center gap-2 cursor-pointer min-w-[180px] justify-between"
                >
                  <span className="truncate">{selectedGroup ? selectedGroup.label : 'All Categories'}</span>
                  <span className="text-[10px] text-[#64748B]">▾</span>
                </button>
                {categoryMenuOpen && (
                  <div className="absolute left-0 top-9 z-30 w-64 bg-white border border-[#E2E8F0] rounded-xl shadow-lg p-2 space-y-1.5">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        autoFocus
                        value={categorySearch}
                        onChange={(e) => setCategorySearch(e.target.value)}
                        placeholder="Search categories..."
                        className="w-full h-7 pl-7 pr-2 text-[11.5px] rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:outline-none focus:border-[#2563EB]"
                      />
                    </div>
                    <div className="max-h-52 overflow-y-auto divide-y divide-[#F8FAFC]">
                      <button
                        type="button"
                        onClick={() => {
                          setCatFilter('');
                          setCategoryMenuOpen(false);
                          setCategorySearch('');
                          setPage(1);
                        }}
                        className={`w-full px-2.5 py-1.5 text-left text-[12px] rounded-md cursor-pointer ${
                          !catFilter ? 'bg-[#EFF6FF] text-[#1E3A8A] font-semibold' : 'text-[#334155] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        All Categories
                      </button>
                      {visibleGroupedCats.map((g) => {
                        const val = g.ids.join(',');
                        const active = catFilter === val;
                        return (
                          <button
                            key={g.key}
                            type="button"
                            onClick={() => {
                              setCatFilter(val);
                              setCategoryMenuOpen(false);
                              setCategorySearch('');
                              setPage(1);
                            }}
                            className={`w-full px-2.5 py-1.5 text-left text-[12px] rounded-md flex items-center justify-between gap-2 cursor-pointer ${
                              active ? 'bg-[#EFF6FF] text-[#1E3A8A] font-semibold' : 'text-[#334155] hover:bg-[#F8FAFC]'
                            }`}
                          >
                            <span className="truncate">{g.label}</span>
                            <span className="text-[11px] font-mono text-[#64748B] shrink-0">({g.productCount})</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <select
                aria-label="Filter by subcategory"
                value={subcatFilter}
                onChange={(e) => { setSubcatFilter(e.target.value); setPage(1); }}
                className="h-8 px-2.5 text-[12px] font-medium bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#172033]"
              >
                <option value="">All Subcategories</option>
                {(attrOptions.subcategories || []).map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>

              <div className="inline-flex items-center gap-1.5 h-8 px-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg">
                {colorFilter && (
                  <span
                    className="w-3 h-3 rounded-full border shrink-0"
                    style={{
                      backgroundColor: getColourSwatch(colorFilter).hex,
                      borderColor: getColourSwatch(colorFilter).border || 'rgba(15,23,42,0.2)',
                    }}
                  />
                )}
                <select
                  aria-label="Filter by colour"
                  value={colorFilter}
                  onChange={(e) => { setColorFilter(e.target.value); setPage(1); }}
                  className="bg-transparent text-[12px] font-medium text-[#172033] focus:outline-none"
                >
                  <option value="">All Colours</option>
                  {(attrOptions.colors || []).map((col) => (
                    <option key={col} value={col}>{col}</option>
                  ))}
                </select>
              </div>

              <select
                aria-label="Filter by size"
                value={sizeFilter}
                onChange={(e) => { setSizeFilter(e.target.value); setPage(1); }}
                className="h-8 px-2.5 text-[12px] font-medium bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#172033]"
              >
                <option value="">All Sizes</option>
                {(activeSizeDept ? getDepartmentSizes(activeSizeDept) : (attrOptions.sizes || [])).map((sz) => (
                  <option key={sz} value={sz}>{sz}</option>
                ))}
              </select>

              <select
                aria-label="Filter by fabric"
                value={fabricFilter}
                onChange={(e) => { setFabricFilter(e.target.value); setPage(1); }}
                className="h-8 px-2.5 text-[12px] font-medium bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#172033] max-w-[175px]"
              >
                <option value="">All Fabrics</option>
                {(attrOptions.fabrics || []).map((f) => (
                  <option key={f} value={f}>{f}</option>
                ))}
              </select>

              <select
                aria-label="Filter by price range"
                value={priceRange}
                onChange={(e) => { setPriceRange(e.target.value); setPage(1); }}
                className="h-8 px-2.5 text-[12px] font-medium bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#172033]"
              >
                {PRICE_RANGE_OPTIONS.map((p) => (
                  <option key={p.key || 'all'} value={p.key}>{p.label}</option>
                ))}
              </select>

              <select
                aria-label="Filter by RFID status"
                value={rfidFilter}
                onChange={(e) => { setRfidFilter(e.target.value); setPage(1); }}
                className="h-8 px-2.5 text-[12px] font-medium bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#172033]"
              >
                <option value="">All RFID Status</option>
                <option value="assigned">Assigned</option>
                <option value="unassigned">Unassigned</option>
                <option value="retired">Retired</option>
              </select>

              {(catFilter || subcatFilter || colorFilter || sizeFilter || fabricFilter || priceRange || rfidFilter || demographicFilter || search) && (
                <button
                  type="button"
                  onClick={() => {
                    setDemographicFilter('');
                    setCatFilter('');
                    setCategorySearch('');
                    setSubcatFilter('');
                    setColorFilter('');
                    setSizeFilter('');
                    setFabricFilter('');
                    setPriceRange('');
                    setStockFilter('');
                    setRfidFilter('');
                    setSearch('');
                    setPage(1);
                  }}
                  className="inline-flex items-center gap-1 h-8 px-2.5 text-[12px] font-medium text-[#2563EB] hover:bg-[#EFF6FF] rounded-lg cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reset
                </button>
              )}
            </div>

            {loading ? <LoadingState message="Loading StyleHub catalogue..." /> : viewMode === 'grid' ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {dresses.map((d) => {
                    const safeImg = resolveSafeProductImage(d);
                    const stBadge = STOCK_BADGE[d.stock_status] || STOCK_BADGE.in_stock;
                    const swatch = getColourSwatch(d.color || d.dress_color);
                    const mainDept = getMainDepartment(d.department);
                    const demoLabel = mainDept === 'kids' && d.demographic ? ` · ${DEPARTMENT_SHORT_LABELS[d.demographic] || d.demographic}` : '';
                    return (
                      <div
                        key={d.id}
                        onClick={() => openDressHistory(d.id)}
                        className="rounded-xl border border-[#E2E8F0] bg-white hover:border-[#2563EB]/60 hover:shadow-sm transition-all overflow-hidden flex flex-col cursor-pointer"
                      >
                        <div className="relative aspect-[4/3] bg-white border-b border-[#F1F5F9] p-3 flex items-center justify-center">
                          {safeImg ? (
                            <img src={safeImg} alt={d.name} className="w-full h-full object-contain" />
                          ) : (
                            <Shirt className="w-10 h-10 text-[#94A3B8]" />
                          )}
                          <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-full text-[10px] font-semibold border bg-[#EFF6FF] border-[#BFDBFE] text-[#1E3A8A]">
                            {DEPARTMENT_LABELS[mainDept] || mainDept}{demoLabel}
                          </span>
                          <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-full text-[10px] font-mono border bg-white/95 border-[#E2E8F0] text-[#475569]">
                            {d.hardware_uid
                              ? `UID: ${d.hardware_uid}`
                              : d.tag_count > 0
                                ? `${d.tag_count} EPC`
                                : 'Unassigned'}
                          </span>
                        </div>
                        <div className="p-3.5 space-y-2 flex-1 flex flex-col justify-between">
                          <div>
                            <div className="flex items-center justify-between gap-1 mb-1">
                              <span className="font-mono text-[11px] text-[#64748B]">{d.sku}</span>
                              <StatusBadge status={stBadge.status} label={stBadge.label} />
                            </div>
                            <div className="text-[13px] font-semibold text-[#172033] line-clamp-2">{d.name}</div>
                            <div className="text-[11px] text-[#64748B] mt-1 flex flex-wrap items-center gap-1.5">
                              <span>{d.category_name || '-'}</span>
                              <span>·</span>
                              <span className="font-medium text-[#334155]">{d.size || d.dress_size || '-'}</span>
                              <span>·</span>
                              <span className="inline-flex items-center gap-1">
                                <span
                                  className="w-2.5 h-2.5 rounded-full border shrink-0"
                                  style={{ backgroundColor: swatch.hex, borderColor: swatch.border || 'rgba(15,23,42,0.18)' }}
                                />
                                {d.color || d.dress_color || '-'}
                              </span>
                            </div>
                          </div>
                          <div className="pt-2 border-t border-[#F1F5F9] flex items-center justify-between text-[12px]">
                            <strong className="text-[#1E3A8A]">{formatInrPrice(d)}</strong>
                            <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label="Edit product"
                                onClick={() => openEditProduct(d)}
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </Button>
                              <Button variant="ghost" size="icon" aria-label="Archive product" onClick={() => setConfirmArchiveDress(d)}>
                                <Trash2 className="w-3.5 h-3.5 text-[#DC2626]" />
                              </Button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <DataTable
                searchValue={search}
                onSearchChange={(val) => { setSearch(val); setPage(1); }}
                searchPlaceholder="Search product name, SKU, RFID tag EPC, brand, or colour..."
                rows={dresses}
                onRowClick={(d) => openDressHistory(d.id)}
                columns={[
                  { key: 'id', label: 'ID', defaultHidden: true, render: (d) => <span className="font-mono text-[12px]">#{d.id}</span> },
                  {
                    key: 'name',
                    label: 'Product',
                    sortable: true,
                    render: (d) => {
                      const safeImg = resolveSafeProductImage(d);
                      return (
                        <div className="flex items-center gap-3">
                          {safeImg ? (
                            <img src={safeImg} alt={d.name} className="w-10 h-10 rounded-lg object-contain border border-[#E2E8F0] bg-white p-0.5 shrink-0" />
                          ) : (
                            <div className="w-10 h-10 rounded-lg bg-[#EFF6FF] text-[#1E3A8A] flex items-center justify-center shrink-0">
                              <Shirt className="w-5 h-5" />
                            </div>
                          )}
                          <div>
                            <span className="font-medium text-[#172033] block">{d.name}</span>
                            <span className="text-[11px] font-mono text-[#64748B]">{d.sku}</span>
                          </div>
                        </div>
                      );
                    },
                  },
                  {
                    key: 'department',
                    label: 'Department',
                    sortable: true,
                    render: (d) => {
                      const mainDept = getMainDepartment(d.department);
                      const demoSub = mainDept === 'kids' && d.demographic ? ` · ${DEPARTMENT_SHORT_LABELS[d.demographic] || d.demographic}` : '';
                      return (
                        <StatusBadge
                          status={mainDept === 'men' ? 'info' : mainDept === 'women' ? 'success' : 'warning'}
                          label={`${DEPARTMENT_LABELS[mainDept] || mainDept}${demoSub}`}
                        />
                      );
                    },
                  },
                  { key: 'category_name', label: 'Category', sortable: true, render: (d) => d.category_name || '-' },
                  { key: 'size', label: 'Size', sortable: true, render: (d) => (d.size || d.dress_size) ? <StatusBadge status="info" label={d.size || d.dress_size} /> : '-' },
                  {
                    key: 'color',
                    label: 'Colour',
                    sortable: true,
                    render: (d) => {
                      const col = d.color || d.dress_color;
                      if (!col) return '-';
                      const sw = getColourSwatch(col);
                      return (
                        <span className="inline-flex items-center gap-1.5 text-[12px] text-[#172033]">
                          <span
                            className="w-3 h-3 rounded-full border shrink-0"
                            style={{ backgroundColor: sw.hex, borderColor: sw.border || 'rgba(15,23,42,0.18)' }}
                          />
                          <span>{col}</span>
                        </span>
                      );
                    },
                  },
                  {
                    key: 'effective_price_inr',
                    label: 'Price',
                    align: 'right',
                    sortable: true,
                    render: (d) => <span className="font-semibold text-[#1E3A8A] tabular-nums">{formatInrPrice(d)}</span>,
                  },
                  {
                    key: 'tag_epcs',
                    label: 'RFID Status',
                    render: (d) => (
                      <div className="flex flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-1">
                          {d.hardware_uid ? (
                            <StatusBadge status="online" label={`Assigned · ${d.hardware_uid}`} />
                          ) : d.hardware_uid_status === 'Retired' ? (
                            <StatusBadge status="offline" label="Retired" />
                          ) : !(d.tag_count > 0) ? (
                            <StatusBadge status="neutral" label="Unassigned" />
                          ) : null}
                          {d.tag_count > 0 && (
                            <StatusBadge
                              status="online"
                              label={`${d.tag_count} EPC${d.tag_count > 1 ? 's' : ''}`}
                            />
                          )}
                        </div>
                        {d.hardware_uid_last_scanned_at && (
                          <span className="text-[10px] text-[#64748B]">
                            Last scan: {new Date(d.hardware_uid_last_scanned_at).toLocaleDateString()}
                          </span>
                        )}
                      </div>
                    ),
                  },
                  {
                    key: 'actions',
                    label: 'Actions',
                    render: (d) => (
                      <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label="Assign RFID Tag"
                          title="Assign Hardware RFID Tag"
                          onClick={() => startHardwareScan('register', d)}
                        >
                          <Radio className="w-4 h-4 text-[#2864DC]" />
                        </Button>
                        {d.hardware_uid && (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label="Unassign RFID Tag"
                            title="Unassign Hardware RFID Tag"
                            onClick={() => setConfirmUnassignHardware(d)}
                          >
                            <Unlink className="w-4 h-4 text-[#D97706]" />
                          </Button>
                        )}
                        <label className="w-8 h-8 rounded-lg hover:bg-[#EFF6FF] text-[#64748B] hover:text-[#2563EB] cursor-pointer flex items-center justify-center transition-colors" title="Upload product image">
                          <Upload className="w-4 h-4" />
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="hidden"
                            onChange={(e) => uploadDressImage(d.id, e.target.files?.[0])}
                          />
                        </label>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Edit product"
                          onClick={() => openEditProduct(d)}
                        >
                          <Edit3 className="w-4 h-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Archive product"
                          onClick={() => setConfirmArchiveDress(d)}
                        >
                          <Trash2 className="w-4 h-4 text-[#DC2626]" />
                        </Button>
                      </div>
                    ),
                  },
                ]}
              />
            )}

            {/* Pagination Footer */}
            {!loading && catalogMeta.total > 0 && (
              <div className="mt-4 pt-3 border-t border-[#F1F5F9] flex flex-wrap items-center justify-between gap-3 text-[12px] text-[#64748B]">
                <span>
                  Showing <strong className="text-[#172033]">{(catalogMeta.page - 1) * CATALOG_PAGE_SIZE + 1}</strong>
                  {' – '}
                  <strong className="text-[#172033]">{Math.min(catalogMeta.page * CATALOG_PAGE_SIZE, catalogMeta.total)}</strong>
                  {' of '}
                  <strong className="text-[#172033]">{catalogMeta.total.toLocaleString()}</strong> styles
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={ChevronLeft}
                    disabled={catalogMeta.page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <span className="px-2 font-medium text-[#172033] tabular-nums">
                    Page {catalogMeta.page} of {catalogMeta.totalPages}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={ChevronRight}
                    disabled={catalogMeta.page >= catalogMeta.totalPages}
                    onClick={() => setPage((p) => Math.min(catalogMeta.totalPages, p + 1))}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </div>
        );
      })()}

      {mode === 'audit-logs' && (
        <Card>
          {loading ? <LoadingState message="Loading security audit logs..." /> : (
            <DataTable
              searchValue={search}
              onSearchChange={setSearch}
              searchPlaceholder="Search actor email, action, or resource..."
              rows={auditLogs.items}
              pagination={auditLogs}
              onPageChange={setPage}
              columns={[
                { key: 'created_at', label: 'Timestamp (UTC)', render: (a) => <span className="font-mono text-[12px] text-[#64748B]">{a.created_at?.slice(0, 19).replace('T', ' ')}</span> },
                { key: 'actor_email', label: 'Actor', render: (a) => a.actor_email || 'System' },
                { key: 'action', label: 'Action', render: (a) => <StatusBadge status={a.action.includes('failed') || a.action.includes('locked') ? 'error' : 'info'} label={a.action} /> },
                { key: 'resource_type', label: 'Resource', render: (a) => `${a.resource_type}${a.resource_id ? ` #${a.resource_id}` : ''}` },
                { key: 'ip_address', label: 'IP Address', defaultHidden: true, render: (a) => <span className="font-mono text-[12px]">{a.ip_address || '-'}</span> },
                { key: 'metadata_json', label: 'Details', render: (a) => <span className="font-mono text-[11px] text-[#64748B] truncate max-w-xs block">{a.metadata_json}</span> },
              ]}
            />
          )}
        </Card>
      )}

      {mode === 'backups' && (
        <div className="space-y-4">
          {restoreValidationResult && (
            <Card
              title={`Restore Validation Passed: ${restoreValidationResult.fileName}`}
              subtitle="Verified in an isolated temporary SQLite instance. Live production database was not modified."
              action={<Button variant="ghost" size="sm" onClick={() => setRestoreValidationResult(null)}>Dismiss</Button>}
            >
              <div className="space-y-2 text-[12.5px]">
                <div className="flex flex-wrap gap-2">
                  <StatusBadge status="online" label={`Integrity: ${restoreValidationResult.integrity}`} />
                  <StatusBadge status="info" label={`${restoreValidationResult.tableCount} Tables`} />
                  <StatusBadge status="info" label={`Products: ${restoreValidationResult.counts?.products ?? 0}`} />
                  <StatusBadge status="info" label={`RFID Tags: ${restoreValidationResult.counts?.rfidTags ?? 0}`} />
                  <StatusBadge status="info" label={`RFID Events: ${restoreValidationResult.counts?.rfidEvents ?? 0}`} />
                </div>
                <p className="text-[#475569]">{restoreValidationResult.restoreInstructions}</p>
              </div>
            </Card>
          )}

          <Card
            title="Database Backup History"
            subtitle="Automated daily snapshots and manual administrator backups stored in the private Supabase backups bucket"
          >
            {loading ? <LoadingState message="Loading database backup history..." /> : (
              <DataTable
                rows={backups}
                columns={[
                  { key: 'file_name', label: 'Backup File', render: (b) => <span className="font-mono text-[12px] font-medium text-[#172033]">{b.file_name}</span> },
                  { key: 'trigger_type', label: 'Trigger', render: (b) => <StatusBadge status="info" label={b.trigger_type || 'manual'} /> },
                  { key: 'created_at', label: 'Date & Time (UTC)', render: (b) => <span className="font-mono text-[12px] text-[#64748B]">{b.created_at?.slice(0, 19).replace('T', ' ')}</span> },
                  { key: 'size_bytes', label: 'File Size', align: 'right', render: (b) => <span className="tabular-nums text-[12px]">{b.size_bytes >= 1048576 ? `${(b.size_bytes / 1048576).toFixed(2)} MB` : `${Math.round((b.size_bytes || 0) / 1024)} KB`}</span> },
                  { key: 'status', label: 'Status', render: (b) => <StatusBadge status={b.status === 'completed' ? 'online' : 'error'} label={b.status} /> },
                  {
                    key: 'actions',
                    label: 'Actions',
                    render: (b) => b.status === 'completed' ? (
                      <div className="flex items-center gap-2">
                        <Button variant="secondary" size="sm" icon={Download} onClick={() => handleDownloadBackup(b)}>
                          Download
                        </Button>
                        <Button
                          variant="tertiary"
                          size="sm"
                          icon={Shield}
                          loading={validatingBackupId === b.id}
                          onClick={() => setConfirmValidateBackup(b)}
                        >
                          Validate Restore
                        </Button>
                      </div>
                    ) : (
                      <span className="text-[11px] text-[#94A3B8]">Unavailable</span>
                    ),
                  },
                ]}
              />
            )}
          </Card>

          <ConfirmDialog
            open={Boolean(confirmValidateBackup)}
            onClose={() => setConfirmValidateBackup(null)}
            onConfirm={handleValidateRestore}
            title="Validate Backup Restore?"
            description={`Download "${confirmValidateBackup?.file_name || ''}" and run SQLite PRAGMA integrity_check in an isolated temporary environment? Your live production database will NOT be overwritten.`}
            confirmLabel="Run Restore Validation"
          />
        </div>
      )}

      {mode === 'data-quality' && (
        loading ? <LoadingState message="Inspecting RFID data quality..." /> : dqData && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <KpiCard title="Processed Fashion Reads" value={dqData.eventStats.processed_events || 0} icon={Activity} />
              <KpiCard title="Duplicate Bursts Filtered" value={dqData.eventStats.duplicate_events || 0} icon={Database} />
              <KpiCard title="Unmapped Tag Events" value={dqData.eventStats.unmapped_tag_events || 0} subValue={`${dqData.unassignedTagsCount} unassigned tags`} icon={Shirt} />
              <KpiCard title="Unmapped / Rejected" value={(dqData.eventStats.unmapped_reader_events || 0) + (dqData.eventStats.rejected_events || 0)} icon={Shield} />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card title="Unmapped Tag EPCs" subtitle="Detected EPCs not yet linked to a fashion SKU">
                <DataTable
                  enableColumnToggle={false}
                  rows={dqData.unmappedTags}
                  emptyTitle="All detected tags are mapped"
                  emptyDescription="Every incoming RFID tag EPC matches an active fashion SKU."
                  columns={[
                    { key: 'tag_epc', label: 'EPC', render: (r) => <span className="font-mono text-[12px]">{r.tag_epc}</span> },
                    { key: 'occurrences', label: 'Events', align: 'right' },
                    { key: 'last_seen', label: 'Last Seen', render: (r) => r.last_seen?.slice(0, 19).replace('T', ' ') },
                  ]}
                />
              </Card>
              <Card title="Unmapped Reader Codes" subtitle="Events received from unregistered reader codes">
                <DataTable
                  enableColumnToggle={false}
                  rows={dqData.unmappedReaders}
                  emptyTitle="All readers are registered"
                  emptyDescription="Zero unknown reader codes encountered."
                  columns={[
                    { key: 'reader_code', label: 'Reader Code', render: (r) => <span className="font-mono text-[12px]">{r.reader_code}</span> },
                    { key: 'occurrences', label: 'Events', align: 'right' },
                    { key: 'last_seen', label: 'Last Seen', render: (r) => r.last_seen?.slice(0, 19).replace('T', ' ') },
                  ]}
                />
              </Card>
            </div>
          </div>
        )
      )}

      {mode === 'simulation' && <SimulationStudioPanel />}

      {/* Unified Product Details Drawer */}
      <DressDetailDrawer
        productId={selectedProductId}
        onClose={() => setSelectedProductId(null)}
        allowImageUpload
        onImageUploaded={loadData}
      />

      {/* Add/Edit Product Modal */}
      <Modal
        open={dressModal}
        onClose={() => setDressModal(false)}
        title={editingDress ? 'Edit Fashion Product' : 'Add Fashion Product'}
        subtitle="Select Department (Men, Women, Boys, Girls, Baby), Category, Size Range, Colour Swatch, and INR Pricing."
        maxWidth="max-w-2xl"
      >
        <form onSubmit={saveDress} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <FormField label="Department" htmlFor="pr-dept" required>
              <select
                id="pr-dept"
                value={dressForm.department}
                onChange={(e) => {
                  const nextDept = e.target.value;
                  const firstCat = (categoriesList.length ? categoriesList : catalog.categories || []).find((c) => c.department === nextDept);
                  const nextSizes = getDepartmentSizes(nextDept);
                  setDressForm({
                    ...dressForm,
                    department: nextDept,
                    category_id: firstCat?.id ? String(firstCat.id) : '',
                    subcategory: firstCat?.name || '',
                    garment_type: firstCat?.name || '',
                    size: nextSizes.includes(dressForm.size) ? dressForm.size : (nextSizes[Math.min(2, nextSizes.length - 1)] || nextSizes[0]),
                    available_sizes: nextSizes.join(', '),
                  });
                }}
                className={INPUT_CLASS}
              >
                <option value="men">Men&apos;s Wear</option>
                <option value="women">Women&apos;s Wear</option>
                <option value="boys">Boys&apos; Wear</option>
                <option value="girls">Girls&apos; Wear</option>
                <option value="baby">Baby Wear</option>
              </select>
            </FormField>
            <FormField label="Category" htmlFor="pr-cat" required>
              <select
                id="pr-cat"
                value={dressForm.category_id}
                onChange={(e) => {
                  const chosen = deptCatsForForm.find((c) => String(c.id) === String(e.target.value));
                  setDressForm({
                    ...dressForm,
                    category_id: e.target.value,
                    subcategory: chosen?.name || dressForm.subcategory || '',
                    garment_type: chosen?.name || dressForm.garment_type || '',
                  });
                }}
                className={INPUT_CLASS}
              >
                <option value="">Select category...</option>
                {deptCatsForForm.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </FormField>
            <FormField label="Subcategory" htmlFor="pr-sub">
              <input id="pr-sub" placeholder="e.g., Casual shirts / Kurtis" value={dressForm.garment_type || dressForm.subcategory} onChange={(e) => setDressForm({ ...dressForm, garment_type: e.target.value, subcategory: e.target.value })} className={INPUT_CLASS} />
            </FormField>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <FormField label="SKU" htmlFor="pr-sku" required>
              <input id="pr-sku" required disabled={Boolean(editingDress)} placeholder="MEN-SHT-315" value={dressForm.sku} onChange={(e) => setDressForm({ ...dressForm, sku: e.target.value })} className={`${INPUT_CLASS} font-mono`} />
            </FormField>
            <FormField label="Selling Price (₹)" htmlFor="pr-price" required>
              <input id="pr-price" type="number" step="1" min="0" value={dressForm.unit_price} onChange={(e) => setDressForm({ ...dressForm, unit_price: e.target.value })} className={INPUT_CLASS} />
            </FormField>
            <FormField label="MRP (₹)" htmlFor="pr-mrp">
              <input id="pr-mrp" type="number" step="1" min="0" value={dressForm.mrp_inr ?? ''} onChange={(e) => setDressForm({ ...dressForm, mrp_inr: e.target.value })} className={INPUT_CLASS} />
            </FormField>
          </div>

          <FormField label="Product Name" htmlFor="pr-name" required>
            <input id="pr-name" required placeholder="e.g., Linen Mandarin Casual Shirt" value={dressForm.name} onChange={(e) => setDressForm({ ...dressForm, name: e.target.value })} className={INPUT_CLASS} />
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <FormField label="Fabric" htmlFor="pr-mat">
              <input id="pr-mat" value={dressForm.material} onChange={(e) => setDressForm({ ...dressForm, material: e.target.value })} placeholder="Combed Cotton / Silk" className={INPUT_CLASS} />
            </FormField>
            <FormField label="Pattern" htmlFor="pr-pat">
              <input id="pr-pat" value={dressForm.pattern || ''} onChange={(e) => setDressForm({ ...dressForm, pattern: e.target.value })} placeholder="Solid / Checked / Printed" className={INPUT_CLASS} />
            </FormField>
            <FormField label="Stock Status" htmlFor="pr-stock">
              <select id="pr-stock" value={dressForm.stock_status} onChange={(e) => setDressForm({ ...dressForm, stock_status: e.target.value })} className={INPUT_CLASS}>
                <option value="in_stock">In Stock</option>
                <option value="low_stock">Low Stock</option>
                <option value="out_of_stock">Out of Stock</option>
                <option value="discontinued">Discontinued</option>
              </select>
            </FormField>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <FormField label="Primary Size" htmlFor="pr-size" required>
              <select id="pr-size" value={dressForm.size} onChange={(e) => setDressForm({ ...dressForm, size: e.target.value })} className={INPUT_CLASS}>
                {getDepartmentSizes(dressForm.department).map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </FormField>
            <FormField label="Colour" htmlFor="pr-color" required>
              <div className="flex items-center gap-2">
                <span
                  className="w-5 h-5 rounded-full border shrink-0"
                  style={{
                    backgroundColor: getColourSwatch(dressForm.color).hex,
                    borderColor: getColourSwatch(dressForm.color).border || 'rgba(15,23,42,0.2)',
                  }}
                />
                <input id="pr-color" list="stylehub-colour-list" required value={dressForm.color} onChange={(e) => setDressForm({ ...dressForm, color: e.target.value })} placeholder="Navy" className={INPUT_CLASS} />
                <datalist id="stylehub-colour-list">
                  {COLOUR_PALETTE.map((c) => <option key={c.name} value={c.name} />)}
                </datalist>
              </div>
            </FormField>
            <FormField label="Available Sizes" htmlFor="pr-avail">
              <input id="pr-avail" value={dressForm.available_sizes} onChange={(e) => setDressForm({ ...dressForm, available_sizes: e.target.value })} className={INPUT_CLASS} />
            </FormField>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <FormField label="Brand" htmlFor="pr-brand">
              <input id="pr-brand" value={dressForm.brand} onChange={(e) => setDressForm({ ...dressForm, brand: e.target.value })} placeholder="StyleHub Studio" className={INPUT_CLASS} />
            </FormField>
            <FormField label="Barcode" htmlFor="pr-barcode">
              <input id="pr-barcode" placeholder="8902026000501" value={dressForm.barcode} onChange={(e) => setDressForm({ ...dressForm, barcode: e.target.value })} className={`${INPUT_CLASS} font-mono`} />
            </FormField>
            <FormField label="Store Zone" htmlFor="pr-zone">
              <select id="pr-zone" value={dressForm.default_zone_id} onChange={(e) => setDressForm({ ...dressForm, default_zone_id: e.target.value })} className={INPUT_CLASS}>
                <option value="">Select zone...</option>
                {catalog.zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
              </select>
            </FormField>
          </div>

          <FormField label="Assign / Link RFID Tag EPC (Optional)" htmlFor="pr-epc" hint="Enforces unique assignment — duplicate active mappings are rejected">
            <input id="pr-epc" placeholder="E280689400005099F1" value={dressForm.tag_epc} onChange={(e) => setDressForm({ ...dressForm, tag_epc: e.target.value })} className={`${INPUT_CLASS} font-mono`} />
          </FormField>

          <FormField label="Description" htmlFor="pr-desc">
            <textarea id="pr-desc" rows={2} value={dressForm.description} onChange={(e) => setDressForm({ ...dressForm, description: e.target.value })} className="w-full p-3 text-[13px] border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20" />
          </FormField>

          <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[#F1F5F9]">
            <Button variant="secondary" disabled={savingDress} onClick={() => setDressModal(false)}>Cancel</Button>
            <Button
              type="button"
              variant="secondary"
              icon={Radio}
              loading={savingDress}
              onClick={(e) => saveDress(e, true)}
            >
              Save &amp; Assign RFID Tag
            </Button>
            <Button type="submit" loading={savingDress}>Save Product</Button>
          </div>
        </form>
      </Modal>

      <RfidScanModal
        open={hwScanModal.open}
        mode={hwScanModal.mode}
        intent={hwScanModal.intent}
        targetProduct={hwScanModal.product}
        onClose={() => setHwScanModal((prev) => ({ ...prev, open: false }))}
        onRegistered={() => {
          refreshCatalog();
          loadData();
        }}
        onViewProduct={(productId) => setSelectedProductId(productId)}
        onRetryScan={() => startHardwareScan(hwScanModal.mode, hwScanModal.product)}
      />

      {/* Add/Edit Category Modal */}
      <Modal open={catModal} onClose={() => setCatModal(false)} title={editingCat ? 'Edit Category' : 'Add Product Category'}>
        <form onSubmit={saveCategory} className="space-y-4">
          <FormField label="Department" htmlFor="cat-dept" required>
            <select id="cat-dept" value={catForm.department} onChange={(e) => setCatForm({ ...catForm, department: e.target.value })} className={INPUT_CLASS}>
              <option value="men">Men&apos;s Wear</option>
              <option value="women">Women&apos;s Wear</option>
              <option value="boys">Boys&apos; Wear</option>
              <option value="girls">Girls&apos; Wear</option>
              <option value="baby">Baby Wear</option>
            </select>
          </FormField>
          <FormField label="Category Name" htmlFor="cat-name" required>
            <input id="cat-name" required placeholder="e.g., Knitwear / Bridal Couture" value={catForm.name} onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} className={INPUT_CLASS} />
          </FormField>
          <FormField label="Description" htmlFor="cat-desc">
            <input id="cat-desc" value={catForm.description} onChange={(e) => setCatForm({ ...catForm, description: e.target.value })} className={INPUT_CLASS} />
          </FormField>
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Sort Order" htmlFor="cat-sort">
              <input id="cat-sort" type="number" value={catForm.sort_order} onChange={(e) => setCatForm({ ...catForm, sort_order: e.target.value })} className={INPUT_CLASS} />
            </FormField>
            <FormField label="Status" htmlFor="cat-active">
              <select id="cat-active" value={catForm.is_active ? '1' : '0'} onChange={(e) => setCatForm({ ...catForm, is_active: e.target.value === '1' })} className={INPUT_CLASS}>
                <option value="1">Active</option>
                <option value="0">Inactive</option>
              </select>
            </FormField>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-[#F1F5F9]">
            <Button variant="secondary" onClick={() => setCatModal(false)}>Cancel</Button>
            <Button type="submit">Save Category</Button>
          </div>
        </form>
      </Modal>

      {/* Bulk CSV Import Modal */}
      <Modal open={importModal} onClose={() => setImportModal(false)} title="Import Products from CSV" maxWidth="max-w-2xl">
        <form onSubmit={importCatalogCsv} className="space-y-4">
          <FormField label="CSV Payload (Header + Rows)" htmlFor="imp-csv">
            <textarea
              id="imp-csv"
              rows={7}
              value={importCsv}
              onChange={(e) => setImportCsv(e.target.value)}
              className="w-full p-3 font-mono text-[12px] border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#2563EB]"
            />
          </FormField>
          <div className="flex justify-end gap-2 pt-2 border-t border-[#F1F5F9]">
            <Button variant="secondary" onClick={() => setImportModal(false)}>Cancel</Button>
            <Button type="submit" loading={importingCsv}>Import Products</Button>
          </div>
        </form>
      </Modal>

      {/* User / Store / Zone Modals */}
      <Modal open={userModal} onClose={() => setUserModal(false)} title={editingUser ? 'Edit User Account' : 'Create User Account'}>
        <form onSubmit={saveUser} className="space-y-4">
          {!editingUser && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Username" htmlFor="u-username" required>
                <input id="u-username" required value={userForm.username} onChange={(e) => setUserForm({ ...userForm, username: e.target.value })} className={INPUT_CLASS} />
              </FormField>
              <FormField label="Work Email" htmlFor="u-email" required>
                <input id="u-email" type="email" required value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} className={INPUT_CLASS} />
              </FormField>
            </div>
          )}
          <FormField label="Full Name" htmlFor="u-fullname" required>
            <input id="u-fullname" required value={userForm.full_name} onChange={(e) => setUserForm({ ...userForm, full_name: e.target.value })} className={INPUT_CLASS} />
          </FormField>
          {!editingUser && (
            <FormField label="Initial Password" htmlFor="u-pass" required hint="Minimum 8 characters">
              <input id="u-pass" type="password" required minLength={8} value={userForm.password} onChange={(e) => setUserForm({ ...userForm, password: e.target.value })} className={INPUT_CLASS} />
            </FormField>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Role" htmlFor="u-role" required>
              <select id="u-role" value={userForm.role_id} onChange={(e) => setUserForm({ ...userForm, role_id: e.target.value })} className={INPUT_CLASS}>
                {rolesData.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </FormField>
            <FormField label="Status" htmlFor="u-status">
              <select id="u-status" value={userForm.status} onChange={(e) => setUserForm({ ...userForm, status: e.target.value })} className={INPUT_CLASS}>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </FormField>
          </div>
          <FormField label="Store Access" htmlFor="u-store">
            <select id="u-store" value={userForm.assigned_store_id} onChange={(e) => setUserForm({ ...userForm, assigned_store_id: e.target.value })} className={INPUT_CLASS}>
              <option value="">StyleHub Fashion Store (Full Access)</option>
              {catalog.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </FormField>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#F1F5F9]">
            <Button variant="secondary" onClick={() => setUserModal(false)}>Cancel</Button>
            <Button type="submit" loading={savingUser}>Save User</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(pwModalUser)} onClose={() => setPwModalUser(null)} title={`Reset Password: ${pwModalUser?.full_name || ''}`}>
        <form onSubmit={resetUserPassword} className="space-y-4">
          <FormField label="New Password" htmlFor="adm-pw" required>
            <input id="adm-pw" type="password" required minLength={8} value={adminNewPw} onChange={(e) => setAdminNewPw(e.target.value)} className={INPUT_CLASS} />
          </FormField>
          <div className="flex justify-end gap-2 pt-2 border-t border-[#F1F5F9]">
            <Button variant="secondary" onClick={() => setPwModalUser(null)}>Cancel</Button>
            <Button type="submit">Reset Password</Button>
          </div>
        </form>
      </Modal>

      <Modal open={storeModal} onClose={() => setStoreModal(false)} title="Store Settings">
        <form onSubmit={saveStore} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Code" htmlFor="st-code" required>
              <input id="st-code" required placeholder="SH-STR-01" value={storeForm.code} onChange={(e) => setStoreForm({ ...storeForm, code: e.target.value })} className={`${INPUT_CLASS} font-mono`} />
            </FormField>
            <FormField label="Store Name" htmlFor="st-name" required>
              <input id="st-name" required value={storeForm.name} onChange={(e) => setStoreForm({ ...storeForm, name: e.target.value })} className={INPUT_CLASS} />
            </FormField>
          </div>
          <FormField label="City" htmlFor="st-city">
            <input id="st-city" value={storeForm.city} onChange={(e) => setStoreForm({ ...storeForm, city: e.target.value })} className={INPUT_CLASS} />
          </FormField>
          <div className="flex justify-end gap-2 pt-2 border-t border-[#F1F5F9]">
            <Button variant="secondary" onClick={() => setStoreModal(false)}>Cancel</Button>
            <Button type="submit">Save Store</Button>
          </div>
        </form>
      </Modal>

      <Modal open={zoneModal} onClose={() => setZoneModal(false)} title="Create Store Zone">
        <form onSubmit={saveZone} className="space-y-4">
          <FormField label="Store" htmlFor="zn-store">
            <input
              id="zn-store"
              type="text"
              readOnly
              value={stores[0]?.name || catalog.stores[0]?.name || 'StyleHub Fashion Store'}
              className={`${INPUT_CLASS} bg-[#F8FAFC] text-[#475569]`}
            />
          </FormField>
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Zone Code" htmlFor="zn-code" required>
              <input id="zn-code" required placeholder="Z-DRS-NEW" value={zoneForm.code} onChange={(e) => setZoneForm({ ...zoneForm, code: e.target.value })} className={`${INPUT_CLASS} font-mono`} />
            </FormField>
            <FormField label="Zone Name" htmlFor="zn-name" required>
              <input id="zn-name" required value={zoneForm.name} onChange={(e) => setZoneForm({ ...zoneForm, name: e.target.value })} className={INPUT_CLASS} />
            </FormField>
          </div>
          <FormField label="Zone Type" htmlFor="zn-type">
            <select id="zn-type" value={zoneForm.zone_type} onChange={(e) => setZoneForm({ ...zoneForm, zone_type: e.target.value })} className={INPUT_CLASS}>
              <option value="display">Display</option>
              <option value="entrance">Entrance</option>
              <option value="aisle">Gallery / Aisle</option>
              <option value="fitting_room">Fitting Suite</option>
              <option value="promotional">Showcase</option>
              <option value="checkout">Checkout</option>
            </select>
          </FormField>
          <div className="flex justify-end gap-2 pt-2 border-t border-[#F1F5F9]">
            <Button variant="secondary" onClick={() => setZoneModal(false)}>Cancel</Button>
            <Button type="submit">Create Zone</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmArchiveDress)}
        onClose={() => setConfirmArchiveDress(null)}
        onConfirm={confirmArchive}
        title="Archive Product"
        description={`Archive "${confirmArchiveDress?.name}" (${confirmArchiveDress?.sku})? Historical interaction metrics remain preserved.`}
        confirmLabel="Archive Product"
        destructive
      />

      <ConfirmDialog
        open={Boolean(confirmUnassignHardware)}
        onClose={() => setConfirmUnassignHardware(null)}
        onConfirm={confirmUnassign}
        title="Unassign Hardware RFID Tag"
        description={`Unassign hardware UID "${confirmUnassignHardware?.hardware_uid}" from "${confirmUnassignHardware?.name}" (${confirmUnassignHardware?.sku})? Historical scan logs and interaction sessions remain preserved, and the tag status will become Retired.`}
        confirmLabel="Unassign RFID"
        destructive
      />

      <ConfirmDialog
        open={confirmClearSim}
        onClose={() => setConfirmClearSim(false)}
        onConfirm={clearSimulatedTelemetry}
        title="Clear Simulated Fashion Data"
        description="Permanently delete all simulated RFID events and simulated interaction sessions? Live hardware data will not be touched."
        confirmLabel="Clear Simulated Data"
        destructive
      />
    </div>
  );
}
