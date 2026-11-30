import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from './lib/theme';
import { AppShell } from './components/AppShell';
import HomePage from './pages/HomePage';
import ServicesPage from './pages/ServicesPage';
import AIChatPage from './pages/AIChatPage';
import SpeedTestPage from './pages/SpeedTestPage';
import FreeFirePage from './pages/FreeFirePage';
import FreeFireServicesPage from './pages/FreeFireServicesPage';
import TrackOrdersPage from './pages/TrackOrdersPage';
import OwnerDashboardPage from './pages/OwnerDashboardPage';
import StorePage from './pages/StorePage';
import ContactPage from './pages/ContactPage';
import SettingsPage from './pages/SettingsPage';
import PrivacyPage from './pages/PrivacyPage';
import TermsPage from './pages/TermsPage';
import ThanksPage from './pages/ThanksPage';
import NotFoundPage from './pages/NotFoundPage';

export default function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/services" element={<ServicesPage />} />
            <Route path="/chat" element={<AIChatPage />} />
            <Route path="/speed-test" element={<SpeedTestPage />} />
            <Route path="/free-fire" element={<FreeFirePage />} />
            <Route path="/free-fire-services" element={<FreeFireServicesPage />} />
            <Route path="/track-orders" element={<TrackOrdersPage />} />
            <Route path="/owner" element={<OwnerDashboardPage />} />
            <Route path="/admin" element={<OwnerDashboardPage />} />
            <Route path="/store" element={<StorePage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/thanks" element={<ThanksPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </ThemeProvider>
  );
}
