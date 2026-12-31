import React from 'react';
import { Form, Input, Select, DatePicker, Checkbox, Radio } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import "../../../assets/scss/hooks/useFiltersFormFields.scss";

const { RangePicker } = DatePicker;

const DEFAULT_FILTER_LABELS = {
    company: 'Company',
    type: 'Type',
    invoice: 'Invoice No',
    date: 'Date',
    party: 'Party',
};

const useFiltersFormFields = (enabledFields = [], fieldConfigs = {}) => {
    const [form] = Form.useForm();

    const handleClear = () => form.resetFields();

    const fieldLabel = (key) => {
        if (!fieldConfigs.showLabels) return undefined;
        return fieldConfigs.labels?.[key] ?? DEFAULT_FILTER_LABELS[key];
    };

    const fieldNodes = {
        company: (
            <Form.Item
                key="company"
                name="filterCompanyId"
                className="filter-item"
                label={fieldLabel('company')}
            >
                <Select
                    className="width-type"
                    placeholder="All Company"
                    showSearch
                    optionFilterProp="label"
                    allowClear
                    loading={fieldConfigs.isCompanyLoading}
                    options={fieldConfigs.companyOptions || []}
                    popupMatchSelectWidth={false}
                />
            </Form.Item>
        ),
        stockChecks: (
            <Form.Item
                key="stockChecks"
                name="stockChecks"
                className="filter-item"
                initialValue={fieldConfigs.stockChecksDefault || []}
            >
                <Checkbox.Group
                    className="filter-checks"
                    options={fieldConfigs.stockChecksOptions || []}
                />
            </Form.Item>
        ),
        fwRadio: (
            <Form.Item
                key="fwRadio"
                name="fwRadio"
                className="filter-item"
                initialValue={fieldConfigs.fwDefault || 'F'}
            >
                <Radio.Group
                    className="filter-radios"
                    options={fieldConfigs.fwOptions || [
                        { label: 'F', value: 'F' },
                        { label: 'W', value: 'W' },
                    ]}
                    optionType="button"
                    buttonStyle="solid"
                />
            </Form.Item>
        ),
        invoice: (
            <Form.Item
                key="invoice"
                name="invoiceNo"
                className="filter-item"
                label={fieldLabel('invoice')}
            >
                <Input
                    className="width-invoice"
                    placeholder="Search Invoice No..."
                    prefix={<SearchOutlined />}
                    allowClear
                />
            </Form.Item>
        ),
        type: (
            <Form.Item
                key="type"
                name="type"
                className="filter-item"
                label={fieldLabel('type')}
            >
                <Select
                    className="width-type"
                    placeholder="Select Type"
                    allowClear
                    options={fieldConfigs.typeOptions || []}
                />
            </Form.Item>
        ),
        party: (
            <Form.Item
                key="party"
                name="party"
                className="filter-item"
                label={fieldLabel('party')}
            >
                <Select
                    className="width-party"
                    placeholder="Select Party"
                    showSearch
                    allowClear
                    loading={fieldConfigs.isPartyLoading}
                    options={fieldConfigs.partyOptions || []}
                    popupMatchSelectWidth={false}
                    virtual
                    optionFilterProp="label"
                    onDropdownVisibleChange={(open) => {
                        if (open) fieldConfigs.onPartyDropdownVisibleChange?.(open);
                    }}
                    filterOption={(input, option) =>
                        (option?.label ?? '').toLowerCase().includes(input.toLowerCase())
                    }
                />
            </Form.Item>
        ),
        date: fieldConfigs.separateDate ? (
            <React.Fragment key="date">
                <Form.Item
                    key="startDate"
                    name="startDate"
                    className="filter-item"
                    label={fieldLabel('startDate')}
                >
                    <DatePicker
                        className="width-single-date"
                        placeholder="Start date"
                        format="DD-MM-YYYY"
                    />
                </Form.Item>
                <Form.Item
                    key="endDate"
                    name="endDate"
                    className="filter-item"
                    label={fieldLabel('endDate')}
                >
                    <DatePicker
                        className="width-single-date"
                        placeholder="End date"
                        format="DD-MM-YYYY"
                    />
                </Form.Item>
            </React.Fragment>
        ) : (
            <Form.Item
                key="date"
                name="dateRange"
                className="filter-item"
                label={fieldLabel('date')}
            >
                <RangePicker className="width-date" placeholder={['Start date', 'End date']} format="DD-MM-YYYY" />
            </Form.Item>
        ),
    };

    const renderFilters = () => (
        <div className="filter-form-container">
            {enabledFields.map((key) => fieldNodes[key] || null)}
        </div>
    );

    return { form, handleClear, renderFilters };
};

export default useFiltersFormFields;
