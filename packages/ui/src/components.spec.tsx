import { renderToStaticMarkup } from 'react-dom/server';
import {
  Alert,
  BrandName,
  Button,
  Dialog,
  FileDropArea,
  Footer,
  Input,
  ProgressBar,
  Select,
  Table,
  affiliationNotice,
  brandName,
} from './index.ts';

const html = (element: React.ReactElement) => renderToStaticMarkup(element);

describe('brand text', () => {
  it('shows the name as text and the footer says the project is not affiliated', () => {
    expect(brandName).toBe('Stark Future');
    expect(affiliationNotice).toBe('Not affiliated with Stark Future');
    expect(html(<BrandName />)).toContain('Stark Future');
    expect(html(<BrandName />)).not.toContain('<img');
    expect(html(<BrandName />)).not.toContain('<svg');
    const footer = html(<Footer />);
    expect(footer).toMatch(/^<footer/);
    expect(footer).toContain('Not affiliated with Stark Future');
  });
});

describe('Button', () => {
  it('renders a button, disabled when disabled and busy while loading', () => {
    expect(html(<Button>Go</Button>)).toMatch(/^<button[^>]*type="button"/);
    expect(html(<Button disabled>Go</Button>)).toContain('disabled=""');
    const loading = html(<Button loading>Go</Button>);
    expect(loading).toContain('aria-busy="true"');
    expect(loading).toContain('disabled=""');
  });

  it('the secondary variant does not look like the primary one', () => {
    expect(html(<Button variant="secondary">Go</Button>)).not.toBe(
      html(<Button variant="primary">Go</Button>),
    );
  });
});

describe('Input and Select', () => {
  it('label the control and tie an error to it', () => {
    const input = html(<Input label="Link" error="Not a link" />);
    expect(input).toContain('Link');
    expect(input).toContain('aria-invalid="true"');
    expect(input).toMatch(/aria-describedby="([^"]+)"/);
    expect(input).toContain('Not a link');
    expect(html(<Input label="Link" />)).not.toContain('aria-invalid="true"');
  });

  it('render the options of a select', () => {
    const select = html(
      <Select
        label="Language"
        options={[
          { value: 'uk', label: 'Ukrainian' },
          { value: 'de', label: 'German' },
        ]}
      />,
    );
    expect(select).toContain('<select');
    expect(select).toContain('value="uk"');
    expect(select).toContain('German');
    expect(html(<Select label="Language" options={[]} error="Choose one" />)).toContain(
      'aria-invalid="true"',
    );
  });
});

describe('FileDropArea', () => {
  it('holds a file input, shows the chosen file and is disabled as a whole', () => {
    const idle = html(<FileDropArea label="Drop a file" />);
    expect(idle).toContain('type="file"');
    expect(idle).toContain('Drop a file');
    expect(
      html(<FileDropArea label="Drop a file" file={{ name: 'report.pdf', size: 2048 }} />),
    ).toContain('report.pdf');
    expect(html(<FileDropArea label="Drop a file" disabled />)).toContain('disabled=""');
  });
});

describe('ProgressBar', () => {
  it('exposes its value to assistive technology and shows a failure', () => {
    const bar = html(<ProgressBar label="Translating" value={40} />);
    expect(bar).toContain('role="progressbar"');
    expect(bar).toContain('aria-valuenow="40"');
    expect(bar).toContain('aria-valuemin="0"');
    expect(bar).toContain('aria-valuemax="100"');
    expect(html(<ProgressBar label="Translating" value={40} status="failed" />)).not.toBe(bar);
  });

  it('keeps the value between 0 and 100', () => {
    expect(html(<ProgressBar label="x" value={250} />)).toContain('aria-valuenow="100"');
    expect(html(<ProgressBar label="x" value={-5} />)).toContain('aria-valuenow="0"');
  });
});

describe('Alert', () => {
  it('shows its code, announces errors and warnings as alerts and the rest as status', () => {
    const error = html(
      <Alert severity="error" code="FILE_TOO_LARGE" title="File too large">
        Maximum is 20 MB.
      </Alert>,
    );
    expect(error).toContain('role="alert"');
    expect(error).toMatch(/<code[^>]*>FILE_TOO_LARGE<\/code>/);
    expect(error).toContain('File too large');
    expect(error).toContain('Maximum is 20 MB.');
    expect(html(<Alert severity="warning" code="W1" title="t" />)).toContain('role="alert"');
    expect(html(<Alert severity="info" code="I1" title="t" />)).toContain('role="status"');
    expect(html(<Alert severity="success" code="S1" title="t" />)).toContain('role="status"');
  });
});

describe('Table', () => {
  const columns = [
    { key: 'name', header: 'Name' },
    { key: 'state', header: 'State' },
  ];

  it('renders a captioned table with its headers and rows', () => {
    const table = html(
      <Table
        caption="Jobs"
        columns={columns}
        rows={[{ name: 'a.pdf', state: 'Done' }]}
        emptyText="No jobs"
      />,
    );
    expect(table).toContain('<caption');
    expect(table).toContain('Jobs');
    expect(table).toMatch(/<th[^>]*scope="col"/);
    expect(table).toContain('a.pdf');
    expect(table).not.toContain('No jobs');
  });

  it('says so when it has no rows', () => {
    expect(
      html(<Table caption="Jobs" columns={columns} rows={[]} emptyText="No jobs" />),
    ).toContain('No jobs');
  });
});

describe('Dialog', () => {
  it('renders nothing while closed and a labelled modal dialog while open', () => {
    expect(
      html(
        <Dialog open={false} title="Delete">
          Sure?
        </Dialog>,
      ),
    ).toBe('');
    const open = html(
      <Dialog open title="Delete">
        Sure?
      </Dialog>,
    );
    expect(open).toContain('role="dialog"');
    expect(open).toContain('aria-modal="true"');
    expect(open).toMatch(/aria-labelledby="([^"]+)"/);
    expect(open).toContain('Delete');
    expect(open).toContain('Sure?');
  });
});
