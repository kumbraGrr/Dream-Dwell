import React from 'react';

const ToggleSwitch = ({ label, checked, onChange, activeColor, style }) => (
  <div style={{ 
    display: 'flex', 
    alignItems: 'center', 
    justifyContent: 'space-between',
    padding: '8px',
    backgroundColor: checked ? `${activeColor}20` : 'rgba(0, 0, 0, 0.05)',
    borderRadius: '6px',
    border: checked ? `2px solid ${activeColor}` : '2px solid transparent',
    ...style
  }}>
    <div style={{ display: 'flex', alignItems: 'center' }}>
      <span style={{ fontSize: '18px', marginRight: '8px' }}>{label.split(' ')[0]}</span>
      <span style={{ fontWeight: '500', color: '#2c3e50' }}>{label.split(' ').slice(1).join(' ')}</span>
    </div>
    <label style={{ 
      position: 'relative', 
      display: 'inline-block', 
      width: '50px', 
      height: '24px' 
    }}>
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        style={{ opacity: 0, width: 0, height: 0 }}
      />
      <span style={{
        position: 'absolute',
        cursor: 'pointer',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: checked ? activeColor : '#ccc',
        borderRadius: '24px',
        transition: '0.3s'
      }}>
        <span style={{
          position: 'absolute',
          content: '""',
          height: '18px',
          width: '18px',
          left: checked ? '26px' : '3px',
          bottom: '3px',
          backgroundColor: 'white',
          borderRadius: '50%',
          transition: '0.3s',
          boxShadow: '0 2px 4px rgba(0,0,0,0.2)'
        }}></span>
      </span>
    </label>
  </div>
);

export default ToggleSwitch;
