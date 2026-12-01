import React from 'react';

// Alert Component
export const Alert = ({ 
  type = 'info', 
  message, 
  onClose, 
  children, 
  className = '',
  persistent = false 
}) => {
  const alertClasses = `alert alert-${type} ${className}`.trim();
  
  return (
    <div className={alertClasses}>
      <div className="alert-content">
        {children || message}
      </div>
      {onClose && !persistent && (
        <button 
          onClick={onClose} 
          className="close-btn"
          aria-label="Close alert"
        >
          &times;
        </button>
      )}
    </div>
  );
};

// Success Alert
export const SuccessAlert = ({ message, onClose, children, className = '' }) => (
  <Alert 
    type="success" 
    message={message} 
    onClose={onClose} 
    className={className}
  >
    {children}
  </Alert>
);

// Error Alert
export const ErrorAlert = ({ message, onClose, children, className = '' }) => (
  <Alert 
    type="error" 
    message={message} 
    onClose={onClose} 
    className={className}
  >
    {children}
  </Alert>
);

// Warning Alert
export const WarningAlert = ({ message, onClose, children, className = '' }) => (
  <Alert 
    type="warning" 
    message={message} 
    onClose={onClose} 
    className={className}
  >
    {children}
  </Alert>
);

// Info Alert
export const InfoAlert = ({ message, onClose, children, className = '' }) => (
  <Alert 
    type="info" 
    message={message} 
    onClose={onClose} 
    className={className}
  >
    {children}
  </Alert>
);

// Loading Alert
export const LoadingAlert = ({ message = 'Loading...', className = '' }) => (
  <Alert 
    type="info" 
    className={`loading-alert ${className}`}
    persistent={true}
  >
    <div className="loading-content">
      <span className="spinner">⏳</span>
      <span>{message}</span>
    </div>
  </Alert>
);
