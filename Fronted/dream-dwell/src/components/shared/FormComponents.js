import React from 'react';

// Form Input Component
export const FormInput = ({ 
  label, 
  type = 'text', 
  value, 
  onChange, 
  placeholder, 
  error, 
  required = false,
  className = '',
  ...props 
}) => (
  <div className={`form-group ${className}`}>
    <label>
      {label}
      {required && <span className="required"> *</span>}
    </label>
    <input
      type={type}
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      className={error ? 'error' : ''}
      {...props}
    />
    {error && <span className="error-text">{error}</span>}
  </div>
);

// Form Select Component
export const FormSelect = ({ 
  label, 
  value, 
  onChange, 
  options, 
  placeholder, 
  error, 
  required = false,
  className = '',
  ...props 
}) => (
  <div className={`form-group ${className}`}>
    <label>
      {label}
      {required && <span className="required"> *</span>}
    </label>
    <select
      value={value}
      onChange={onChange}
      className={error ? 'error' : ''}
      {...props}
    >
      {placeholder && <option value="">{placeholder}</option>}
      {options.map(option => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
    {error && <span className="error-text">{error}</span>}
  </div>
);

// Form Textarea Component
export const FormTextarea = ({ 
  label, 
  value, 
  onChange, 
  placeholder, 
  error, 
  required = false,
  rows = 4,
  className = '',
  ...props 
}) => (
  <div className={`form-group ${className}`}>
    <label>
      {label}
      {required && <span className="required"> *</span>}
    </label>
    <textarea
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      rows={rows}
      className={error ? 'error' : ''}
      {...props}
    />
    {error && <span className="error-text">{error}</span>}
  </div>
);

// Form Checkbox Component
export const FormCheckbox = ({ 
  label, 
  checked, 
  onChange, 
  error, 
  className = '',
  ...props 
}) => (
  <div className={`form-group checkbox-group ${className}`}>
    <label className="checkbox-label">
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className={error ? 'error' : ''}
        {...props}
      />
      <span className="checkbox-text">{label}</span>
    </label>
    {error && <span className="error-text">{error}</span>}
  </div>
);

// Form Button Component
export const FormButton = ({ 
  type = 'button', 
  variant = 'primary', 
  size = 'medium',
  loading = false,
  disabled = false,
  children, 
  className = '',
  ...props 
}) => {
  const baseClasses = `btn btn-${variant} btn-${size}`;
  const classes = `${baseClasses} ${className} ${loading ? 'loading' : ''}`.trim();
  
  return (
    <button
      type={type}
      className={classes}
      disabled={disabled || loading}
      {...props}
    >
      {loading && <span className="spinner">⏳</span>}
      {children}
    </button>
  );
};

// Form Actions Component
export const FormActions = ({ children, className = '' }) => (
  <div className={`form-actions ${className}`}>
    {children}
  </div>
);

// Form Modal Component
export const FormModal = ({ 
  isOpen, 
  onClose, 
  title, 
  children, 
  className = '',
  /** When false, only X / Cancel close the modal (avoids accidental dismiss + lost edits). */
  closeOnBackdropClick = false,
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="form-modal"
      onClick={closeOnBackdropClick ? onClose : undefined}
      role="presentation"
    >
      <div className={`form-content ${className}`} onClick={e => e.stopPropagation()}>
        {title && (
          <div className="form-header">
            <h3>{title}</h3>
            <button 
              type="button" 
              className="close-btn" 
              onClick={onClose}
              aria-label="Close"
            >
              &times;
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
};
