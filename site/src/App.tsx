import { Navbar } from './components/Navbar'
import { HeroSection } from './components/HeroSection'
import { OomSimulator } from './components/OomSimulator'
import { ArchitectureSection } from './components/ArchitectureSection'
import { ApiQuickstartSection } from './components/ApiQuickstartSection'
import { BoundariesSection } from './components/BoundariesSection'
import { SiteFaq } from './components/SiteFaq'
import { Footer } from './components/Footer'

export function App() {
  return (
    <>
      <Navbar />
      <main>
        <HeroSection />
        <OomSimulator />
        <ArchitectureSection />
        <ApiQuickstartSection />
        <BoundariesSection />
        <SiteFaq />
      </main>
      <Footer />
    </>
  )
}

export default App
