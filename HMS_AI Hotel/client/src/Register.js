import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import './Auth.css';

function Register() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setMessage('');
    if (password !== confirmPassword) {
      setError('Mật khẩu xác nhận không khớp!');
      return;
    }
    try {
      const res = await fetch('http://localhost:5000/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Đăng ký thất bại');
      setMessage(data.message);
      // Xóa dữ liệu trong các ô input sau khi đăng ký thành công
      setName('');
      setEmail('');
      setPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="auth-container">
      <h2>ĐĂNG KÝ</h2>
      <form onSubmit={handleSubmit}>
        <label>Họ tên</label>
        <input type="text" placeholder="Họ tên" value={name} onChange={e => setName(e.target.value)} required />
        <label>Email</label>
        <input type="email" placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} required />
        <label>Mật khẩu</label>
        <div className="password-field">
          <input type={showPassword ? 'text' : 'password'} placeholder="Mật khẩu" value={password} onChange={e => setPassword(e.target.value)} required />
          <span className="toggle-password" onClick={() => setShowPassword(!showPassword)}>{showPassword ? 'Ẩn' : 'Hiện'}</span>
        </div>
        <label>Xác nhận mật khẩu</label>
        <div className="password-field">
          <input type={showConfirmPassword ? 'text' : 'password'} placeholder="Xác nhận mật khẩu" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} required />
          <span className="toggle-password" onClick={() => setShowConfirmPassword(!showConfirmPassword)}>{showConfirmPassword ? 'Ẩn' : 'Hiện'}</span>
        </div>
        <button className="btn-primary" type="submit">Tiếp tục</button>
      </form>
      {error && <div className="error-msg">{error}</div>}
      {message && <div className="success-msg">{message}</div>}
      <div className="or">hoặc tiếp tục với</div>
      <button className="btn-google"><img src="/google_login.png" alt="Google" /> Google</button>
      <div className="auth-links">
        <span>Bạn đã có tài khoản?</span>
        <Link to="/login">Đăng nhập</Link>
      </div>
    </div>
  );
}

export default Register;
