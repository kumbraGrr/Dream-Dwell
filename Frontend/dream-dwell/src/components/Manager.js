import React, { useState } from 'react';
import ConfigurationManager from './ConfigurationManagerRefactored';
import CategoryManager from './CategoryManager';
import IconManager from './IconManager';
import MarketPriceManager from './MarketPriceManager';
import MarketPriceMapViewer from './MarketPriceMapViewer';
import MarketPriceLevelsManager from './MarketPriceLevelsManager';
import NjuskaloListImport from './NjuskaloListImport';
import CenterProximitySettings from './CenterProximitySettings';
import HexScoreExplorer from './HexScoreExplorer';
import PoiVisualizer from './PoiVisualizer';
import ScoreTuner from './ScoreTuner';
import ShapefileImportManager from './ShapefileImportManager';
import CalculationsManager from './CalculationsManager';
import ProjectSourcesManager from './ProjectSourcesManager';
import ProjectCandidatesManager from './ProjectCandidatesManager';
import ReportSectionsManager from './ReportSectionsManager';
import CustomerTokensManager from './CustomerTokensManager';
import './Manager.css';

/**
 * Manager Component
 * Main navigation component for all management interfaces
 * Provides tabs for Configuration, Category, and Icon management
 */
const Manager = () => {
  const [activeTab, setActiveTab] = useState('configurations');

  const tabs = [
    { id: 'configurations', label: 'Configurations', component: ConfigurationManager },
    { id: 'categories', label: 'Categories', component: CategoryManager },
    { id: 'icons', label: 'Icons', component: IconManager },
    { id: 'market-prices', label: 'Tržišne cijene', component: MarketPriceManager },
    { id: 'njuskalo-import', label: 'Njuškalo lista', component: NjuskaloListImport },
    { id: 'price-map', label: 'Karta cijena', component: MarketPriceMapViewer },
    { id: 'price-levels', label: 'Razine cijena', component: MarketPriceLevelsManager },
    { id: 'hex-scores', label: 'Hex ocjene', component: HexScoreExplorer },
    { id: 'score-tuner', label: 'Ugađanje ocjene', component: ScoreTuner },
    { id: 'poi-visualizer', label: 'POI vizualizator', component: PoiVisualizer },
    { id: 'center-proximity', label: 'Blizina centru', component: CenterProximitySettings },
    { id: 'shapefile-import', label: 'Shapefile uvoz', component: ShapefileImportManager },
    { id: 'calculations', label: 'Kalkulacije', component: CalculationsManager },
    { id: 'project-sources', label: 'Izvori projekata', component: ProjectSourcesManager },
    { id: 'project-candidates', label: 'Predloženi projekti', component: ProjectCandidatesManager },
    { id: 'report-sections', label: 'Izvještaj', component: ReportSectionsManager },
    { id: 'customer-tokens', label: 'Pristupni linkovi', component: CustomerTokensManager }
  ];

  const ActiveComponent = tabs.find(tab => tab.id === activeTab)?.component || ConfigurationManager;

  return (
    <div className="manager">
      <div className="manager-header">
        <h1>DreamDwell Manager</h1>
        <p>Manage your application's configurations, categories, and icons</p>
      </div>

      {/* Navigation Tabs */}
      <div className="manager-nav">
        {tabs.map(tab => (
          <button
            key={tab.id}
            className={`nav-tab ${activeTab === tab.id ? 'active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Active Component */}
      <div
        /* `manager-content--map` gasi skrolanje (`overflow: hidden`) i služi
           tabovima koji su SAMO karta i pune visinu. Tab koji uz kartu ima i
           dugačak sadržaj (npr. „Ugađanje ocjene" s 35 kategorija) ovdje NE
           smije biti — inače mu se sve ispod karte odreže i ne da se doskrolati.
           Naučeno na `score-tuner`, koji je ovdje stajao i bio neupotrebljiv. */
        className={`manager-content${['price-map', 'hex-scores', 'poi-visualizer'].includes(activeTab) ? ' manager-content--map' : ''}`}
      >
        <ActiveComponent />
      </div>
    </div>
  );
};

export default Manager;
