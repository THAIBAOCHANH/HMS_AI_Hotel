import React, { useEffect, useMemo, useRef, useState } from 'react';
import './HomePage.css';
import { authHeaders } from './auth';

export default function AdminServices({ isModal, onClose }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newSvc, setNewSvc] = useState({ name: '', description: '', price: '', status: 'Hoạt động' });
  const [newErrors, setNewErrors] = useState({});

  const fetchServices = async (queryVal = q) => {
    setLoading(true); setError('');
    try {
  const res = await fetch(`/api/admin/services${queryVal ? ('?q=' + encodeURIComponent(queryVal)) : ''}`, { headers: { ...authHeaders() } });
      if (!res.ok) throw new Error('Không tải được dịch vụ');
      const j = await res.json();
      setItems(Array.isArray(j.services) ? j.services : []);
    } catch (e) {
      setError(e.message || 'Lỗi tải dữ liệu');
      setItems([]);
    } finally { setLoading(false); }
  };

  useEffect(() => { fetchServices(''); }, []);

  // Live search debounce
  const debounceRef = useRef(null);
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => { fetchServices(q); }, 250);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [q]);

  const updateField = (id, field, value) => {
    setItems(prev => prev.map(it => it.id === id ? { ...it, [field]: value } : it));
  };

  const handleSave = async (it) => {
    try {
      const payload = { name: it.name, description: it.description, price: Number(it.price), status: it.status };
  const res = await fetch(`/api/admin/services/${it.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(payload) });
      if (!res.ok) throw new Error('Lưu thất bại');
      await fetchServices(q);
      alert('Đã lưu dịch vụ');
    } catch (e) { alert(e.message || 'Lỗi lưu'); }
  };

  const handleDelete = async (it) => {
    if (!window.confirm('Xóa dịch vụ này?')) return;
    try {
  const res = await fetch(`/api/admin/services/${it.id}`, { method: 'DELETE', headers: { ...authHeaders() } });
      if (!res.ok) throw new Error('Xóa thất bại');
      await fetchServices(q);
    } catch (e) { alert(e.message || 'Lỗi xóa'); }
  };

  const handleToggleStatus = async (it) => {
    try {
      const next = it.status === 'Hoạt động' ? 'Tạm dừng' : 'Hoạt động';
  const res = await fetch(`/api/admin/services/${it.id}/status`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ status: next }) });
      if (!res.ok) throw new Error('Cập nhật trạng thái thất bại');
      await fetchServices(q);
    } catch (e) { alert(e.message || 'Lỗi'); }
  };

  const computedErrors = useMemo(() => {
    const e = {};
    if (!newSvc.name || !newSvc.name.trim()) e.name = 'Vui lòng nhập tên dịch vụ';
    const p = Number(newSvc.price);
    if (!Number.isFinite(p) || p < 0) e.price = 'Giá phải là số không âm';
    if (!newSvc.status) e.status = 'Vui lòng chọn trạng thái';
    return e;
  }, [newSvc]);
  const isFormValid = useMemo(() => Object.keys(computedErrors).length === 0, [computedErrors]);
  const tooltipText = useMemo(() => {
    if (isFormValid || creating) return '';
    const msgs = [];
    if (computedErrors.name) msgs.push(computedErrors.name);
    if (computedErrors.price) msgs.push(computedErrors.price);
    if (computedErrors.status) msgs.push(computedErrors.status);
    return msgs.join('; ');
  }, [computedErrors, isFormValid, creating]);

  const handleCreate = async () => {
    setNewErrors(computedErrors);
    if (!isFormValid) return;
    setCreating(true);
    try {
      const payload = {
        name: newSvc.name.trim(),
        description: newSvc.description || '',
        price: Number(newSvc.price),
        status: newSvc.status || 'Hoạt động'
      };
  const res = await fetch('/api/admin/services', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(payload) });
      if (!res.ok) {
        let msg = 'Tạo thất bại';
        try { const j = await res.json(); if (j?.message) msg = j.message; } catch { const t = await res.text(); if (t) msg = t; }
        throw new Error(msg);
      }
      setNewSvc({ name: '', description: '', price: '', status: 'Hoạt động' });
      setNewErrors({});
      await fetchServices(q);
      setCreating(false);
      alert('Tạo dịch vụ thành công');
      setIsCreateOpen(false);
    } catch (e) { alert(e.message || 'Lỗi tạo'); setCreating(false); }
  };

  return (
    <div className="admin-services" style={{ padding: isModal ? 0 : '80px 12px 20px' }}>
      {!isModal && (
        <header className="home-header" style={{ position: 'sticky', top: 0 }}>
          <div className="home-header-left">
            <img src="/logo.png" alt="logo" className="home-header-logo" />
            <a href="/" className="home-header-title home-header-home-btn">TRANG CHỦ</a>
          </div>
        </header>
      )}
      <div className="ph-table" style={{ padding: 16 }}>
        <h2 className="home-rooms-title" style={{ textAlign: 'left', marginTop: 0 }}>Quản lý dịch vụ khách sạn</h2>
        <form onSubmit={(e)=>e.preventDefault()} className="au-toolbar">
          <div className="au-group">
            <input className="au-input" placeholder="Tìm kiếm dịch vụ..." value={q} onChange={e=>setQ(e.target.value)} />
            <button className="ph-btn ph-btn--secondary" type="button" onClick={()=>{ setQ(''); fetchServices(''); }}>Làm mới</button>
          </div>
          <button className="ph-btn au-add-btn" type="button" onClick={()=>{ setIsCreateOpen(true); setNewErrors({}); }}>+ Thêm dịch vụ</button>
        </form>
        {loading ? <div style={{ color:'#666' }}>Đang tải...</div> : error ? <div style={{ color:'#b42318' }}>{error}</div> : (
          <div>
            <div className="ph-tr ph-head" style={{ gridTemplateColumns: '70px 1.3fr 1.6fr 1fr 1fr 1.2fr' }}>
              <div className="ph-td">ID</div>
              <div className="ph-td">Tên dịch vụ</div>
              <div className="ph-td">Mô tả</div>
              <div className="ph-td">Giá (VNĐ)</div>
              <div className="ph-td">Trạng thái</div>
              <div className="ph-td">Hành động</div>
            </div>
            {items.length === 0 ? (
              <div className="ph-td" style={{ padding: 12, color: '#666' }}>Không có dịch vụ nào.</div>
            ) : items.map(it => (
              <div key={it.id} className="ph-tr" style={{ gridTemplateColumns: '70px 1.3fr 1.6fr 1fr 1fr 1.2fr' }}>
                <div className="ph-td">{it.id}</div>
                <div className="ph-td"><input value={it.name || ''} onChange={e=>updateField(it.id, 'name', e.target.value)} /></div>
                <div className="ph-td"><input value={it.description || ''} onChange={e=>updateField(it.id, 'description', e.target.value)} /></div>
                <div className="ph-td"><input type="number" min="0" value={it.price ?? ''} onChange={e=>updateField(it.id, 'price', e.target.value)} /></div>
                <div className="ph-td">
                  <select value={it.status || 'Hoạt động'} onChange={e=>updateField(it.id, 'status', e.target.value)}>
                    <option>Hoạt động</option>
                    <option>Tạm dừng</option>
                  </select>
                </div>
                <div className="ph-td">
                  <button className="ph-btn" type="button" onClick={()=>handleSave(it)}>Sửa</button>
                  <button className="ph-btn ph-btn--secondary" type="button" onClick={()=>handleDelete(it)}>Xóa</button>
                  <button className="ph-btn" type="button" onClick={()=>handleToggleStatus(it)}>{it.status === 'Hoạt động' ? 'Tạm dừng' : 'Kích hoạt'}</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {isCreateOpen && (
        <div className="profile-overlay" onMouseDown={(e)=>{ if (e.target===e.currentTarget) setIsCreateOpen(false); }}>
          <div className="profile-modal" onMouseDown={(e)=>e.stopPropagation()} style={{ width: 720, maxWidth:'98%' }}>
            <div className="ph-table" style={{ padding: 16 }}>
              <h3 style={{ marginTop:0 }}>Thêm dịch vụ</h3>
              <div className="au-create">
                <label>Tên dịch vụ
                  <input placeholder="Nhập tên dịch vụ" className={computedErrors.name ? 'au-error' : ''} value={newSvc.name} onChange={e=>{ setNewSvc({...newSvc, name:e.target.value}); if (newErrors.name) setNewErrors({...newErrors, name: undefined}); }} />
                  {newErrors.name ? <div style={{ color:'#b42318', fontSize:12, marginTop:4 }}>{newErrors.name}</div> : null}
                </label>
                <label>Mô tả
                  <input placeholder="Mô tả ngắn" value={newSvc.description} onChange={e=> setNewSvc({...newSvc, description:e.target.value})} />
                </label>
                <label>Giá (VNĐ)
                  <input type="number" min="0" placeholder="0" className={computedErrors.price ? 'au-error' : ''} value={newSvc.price} onChange={e=>{ setNewSvc({...newSvc, price:e.target.value}); if (newErrors.price) setNewErrors({...newErrors, price: undefined}); }} />
                  {newErrors.price ? <div style={{ color:'#b42318', fontSize:12, marginTop:4 }}>{newErrors.price}</div> : null}
                </label>
                <label>Trạng thái
                  <select className={computedErrors.status ? 'au-error' : ''} value={newSvc.status} onChange={e=>{ setNewSvc({...newSvc, status:e.target.value}); if (newErrors.status) setNewErrors({...newErrors, status: undefined}); }}>
                    <option>Hoạt động</option>
                    <option>Tạm dừng</option>
                  </select>
                  {newErrors.status ? <div style={{ color:'#b42318', fontSize:12, marginTop:4 }}>{newErrors.status}</div> : null}
                </label>
              </div>
              <div style={{ marginTop:12, display:'flex', gap:8, justifyContent:'center' }}>
                <span title={(!isFormValid && !creating) ? tooltipText : ''} style={{ display:'inline-block' }}>
                  <button className="ph-btn" onClick={handleCreate} disabled={creating || !isFormValid} type="button">{creating ? 'Đang tạo...' : 'Tạo'}</button>
                </span>
                <button className="ph-btn ph-btn--secondary" onClick={()=>setIsCreateOpen(false)} type="button">Hủy</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
