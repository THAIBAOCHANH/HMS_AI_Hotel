import React, { useEffect, useRef, useState } from 'react';
import './HomePage.css';
import { authHeaders, getUserRole } from './auth';

const STATUS_FILTERS = [
  { key: '', label: 'Tất cả trạng thái' },
  { key: 'success', label: 'Thành công' },
  { key: 'confirmed', label: 'Đã xác nhận' },
  { key: 'pending', label: 'Chờ thanh toán' },
  { key: 'canceled', label: 'Đã hủy' },
];

export default function AdminBookings({ isModal, onClose }) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);

  const fetchList = async () => {
    setLoading(true); setError('');
    try {
      const url = new URL('/api/admin/bookings', window.location.origin);
      if (q) url.searchParams.set('q', q);
      if (status) url.searchParams.set('status', status);
  const res = await fetch(url, { headers: { ...authHeaders() } });
      if (!res.ok) throw new Error('Không tải được danh sách đặt phòng');
      const j = await res.json();
      setItems(Array.isArray(j.items) ? j.items : []);
    } catch (e) { setError(e.message || 'Lỗi tải dữ liệu'); setItems([]); }
    finally { setLoading(false); }
  };

  useEffect(() => { fetchList(); }, []);
  const debounceRef = useRef(null);
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(fetchList, 250);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [q, status]);

  return (
    <div className="admin-rooms" style={{ padding: isModal ? 0 : '80px 12px 20px' }}>
      {!isModal && (
        <header className="home-header" style={{ position: 'sticky', top: 0 }}>
          <div className="home-header-left">
            <img src="/logo.png" alt="logo" className="home-header-logo" />
            <a href="/" className="home-header-title home-header-home-btn">TRANG CHỦ</a>
          </div>
        </header>
      )}
      <div className="ph-table" style={{ padding: 16 }}>
        <h2 className="home-rooms-title" style={{ textAlign: 'left', marginTop: 0 }}>Quản lý đặt phòng</h2>
        <form onSubmit={(e)=>e.preventDefault()} className="au-toolbar" style={{ gridTemplateColumns: '1fr auto auto' }}>
          <div className="au-group">
            <input className="au-input" placeholder="Tìm kiếm khách hàng..." value={q} onChange={e=>setQ(e.target.value)} />
          </div>
          <select className="ph-btn ph-btn--secondary" value={status} onChange={e=>setStatus(e.target.value)} style={{ height: 36 }}>
            {STATUS_FILTERS.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
          <button className="ph-btn au-add-btn" type="button" onClick={()=>alert('Chức năng thêm đặt phòng sẽ sớm có!')}>+ Thêm đặt phòng</button>
        </form>

        {loading ? <div style={{ color:'#666' }}>Đang tải...</div> : error ? <div style={{ color:'#b42318' }}>{error}</div> : (
          <div>
            <div className="ph-tr ph-head" style={{ gridTemplateColumns: '130px 1.5fr 1.1fr 0.9fr 1.2fr 1.1fr 1.1fr 1fr 0.9fr' }}>
              <div className="ph-td">Mã đơn</div>
              <div className="ph-td">Khách hàng</div>
              <div className="ph-td">SĐT</div>
              <div className="ph-td">Số phòng</div>
              <div className="ph-td">Loại phòng</div>
              <div className="ph-td">Ngày nhận</div>
              <div className="ph-td">Ngày trả</div>
              <div className="ph-td">Trạng thái</div>
              <div className="ph-td">Hành động</div>
            </div>
            {items.length === 0 ? (
              <div className="ph-td" style={{ padding: 12, color: '#666' }}>Không có đặt phòng nào.</div>
            ) : items.map(it => (
              <div key={it.bookingId} className="ph-tr" style={{ gridTemplateColumns: '130px 1.5fr 1.1fr 0.9fr 1.2fr 1.1fr 1.1fr 1fr 0.9fr' }}>
                <div className="ph-td">{it.code}</div>
                <div className="ph-td">{it.customerName || '—'}</div>
                <div className="ph-td">{it.customerPhone || '—'}</div>
                <div className="ph-td">{it.roomName || '—'}</div>
                <div className="ph-td">{it.roomType || '—'}</div>
                <div className="ph-td">{fmtDate(it.checkIn)}</div>
                <div className="ph-td">{fmtDate(it.checkOut)}</div>
                <div className="ph-td">{renderStatus(it.statusKey)}</div>
                <div className="ph-td">
                  <button className="ph-btn ph-btn--secondary" type="button" onClick={()=>setDetail(it)}>Chi tiết</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {detail && (
        <div className="profile-overlay" onMouseDown={(e)=>{ if (e.target===e.currentTarget) setDetail(null); }}>
          <div className="profile-modal" onMouseDown={(e)=>e.stopPropagation()} style={{ width: 720, maxWidth:'98%' }}>
            <div className="ph-table" style={{ padding: 16 }}>
              <h3 style={{ margin: 0 }}>Chi tiết đặt phòng</h3>
              <div style={{ marginTop: 10, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div><b>Mã đơn:</b> {detail.code}</div>
                <div><b>Trạng thái:</b> {renderStatus(detail.statusKey)}</div>
                <div><b>Khách hàng:</b> {detail.customerName || '—'}</div>
                <div><b>SĐT:</b> {detail.customerPhone || '—'}</div>
                <div><b>Email:</b> {detail.customerEmail || '—'}</div>
                <div><b>Khách sạn:</b> {detail.hotelName || '—'}</div>
                <div><b>Phòng:</b> {detail.roomName || '—'}</div>
                <div><b>Loại phòng:</b> {detail.roomType || '—'}</div>
                <div><b>Ngày nhận:</b> {fmtDate(detail.checkIn)}</div>
                <div><b>Ngày trả:</b> {fmtDate(detail.checkOut)}</div>
                <div><b>Số đêm:</b> {detail.nights}</div>
                <div><b>Khách:</b> {detail.guests}</div>
                <div><b>Tổng tiền:</b> {Number(detail.total || 0).toLocaleString('vi-VN')} VNĐ</div>
                <div><b>Thanh toán:</b> {detail.method || '—'}</div>
              </div>
              <div style={{ marginTop: 12, textAlign: 'right' }}>
                <button className="ph-btn" onClick={()=>setDetail(null)}>Đóng</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function renderStatus(k) {
  const v = String(k||'').toLowerCase();
  if (v === 'success') return 'Thành công';
  if (v === 'confirmed') return 'Đã xác nhận';
  if (v === 'pending') return 'Chờ thanh toán';
  if (v === 'canceled') return 'Đã hủy';
  return '—';
}

function fmtDate(d){ if(!d) return '—'; const dt=new Date(d); const dd=String(dt.getDate()).padStart(2,'0'); const mm=String(dt.getMonth()+1).padStart(2,'0'); const yy=dt.getFullYear(); return `${dd}/${mm}/${yy}`; }
