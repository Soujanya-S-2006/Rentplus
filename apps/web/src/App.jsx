import { useEffect } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import Navbar from './components/Navbar.jsx';
import { useAuth } from './auth.jsx';
import Home from './pages/Home.jsx';
import PropertyPage from './pages/PropertyPage.jsx';
import { Login, Register, ForgotPassword, ResetPassword, VerifyContact } from './pages/Auth.jsx';
import Messages from './pages/Messages.jsx';
import Tours from './pages/Tours.jsx';
import OwnerDashboard from './pages/OwnerDashboard.jsx';
import ListingForm from './pages/ListingForm.jsx';
import Admin from './pages/Admin.jsx';
import VideoCall from './pages/VideoCall.jsx';

function RequireAuth({ roles, children }) {
  const { user } = useAuth();
  const loc = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  if (user.status === 'suspended') return <div className="container page"><div className="alert alert-error">Your account is suspended. Contact support.</div></div>;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  return children;
}

function ScrollToTop() { const { pathname } = useLocation(); useEffect(() => { window.scrollTo(0, 0); }, [pathname]); return null; }

export default function App() {
  return (
    <>
      <ScrollToTop />
      <Navbar />
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/property/:id" element={<PropertyPage />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register fixedRole="tenant" />} />
          <Route path="/register/tenant" element={<Register fixedRole="tenant" />} />
          <Route path="/register/owner" element={<Register fixedRole="owner" />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/verify" element={<RequireAuth><VerifyContact /></RequireAuth>} />
          <Route path="/messages" element={<RequireAuth><Messages /></RequireAuth>} />
          <Route path="/messages/:id" element={<RequireAuth><Messages /></RequireAuth>} />
          <Route path="/call/:id" element={<RequireAuth><VideoCall /></RequireAuth>} />
          <Route path="/tours" element={<RequireAuth><Tours /></RequireAuth>} />
          <Route path="/owner" element={<RequireAuth roles={['owner', 'admin']}><OwnerDashboard /></RequireAuth>} />
          <Route path="/owner/new" element={<RequireAuth roles={['owner', 'admin']}><ListingForm /></RequireAuth>} />
          <Route path="/owner/edit/:id" element={<RequireAuth roles={['owner', 'admin']}><ListingForm /></RequireAuth>} />
          <Route path="/admin" element={<RequireAuth roles={['admin']}><Admin /></RequireAuth>} />
          <Route path="*" element={<div className="container page"><h1>Page not found</h1><Link to="/">Back to listings</Link></div>} />
        </Routes>
      </main>
      <footer className="footer"><div className="container">RentPlus ? Direct owner-to-tenant rentals. Admin approval required before public listing.</div></footer>
    </>
  );
}
