import {
  ArrowRightLeft,
  Bus as BusIcon,
  Check,
  Copy,
  DoorOpen,
  Edit3,
  Eye,
  FolderOpen,
  ImagePlus,
  Layers,
  Plus,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import {
  type BusCellType,
  type BusSeatCell,
  type RegisteredBus,
  type SeatTemplate,
  type SeatType,
  webApi,
} from '../api';

interface Props {
  operator: any;
  buses: RegisteredBus[];
  seatTemplates: SeatTemplate[];
  currency: string;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string) => void;
  onBusSaved?: (bus: RegisteredBus) => void;
}

const BOOKABLE_TYPES: BusCellType[] = [
  'seat',
  'sleeper_single',
  'sleeper_double',
  'semi_sleeper',
];

function isBookable(t: BusCellType): boolean {
  return BOOKABLE_TYPES.includes(t);
}

const BUS_AMENITIES = [
  'Wi-Fi',
  'AC',
  'USB-C Power',
  'Live GPS',
  'Reading Light',
  'Blanket',
  'Water Bottle',
  'CCTV',
  'Washroom',
];

const TOOL_PALETTE: { type: BusCellType | 'select' | 'erase'; label: string; badge: string }[] = [
  { type: 'select', label: 'Select / Inspect', badge: '👆' },
  { type: 'seat', label: 'Seater', badge: '💺' },
  { type: 'semi_sleeper', label: 'Semi-Sleeper', badge: '🛋️' },
  { type: 'sleeper_single', label: 'Single Sleeper', badge: '🛏️' },
  { type: 'sleeper_double', label: 'Double Sleeper', badge: '🛌' },
  { type: 'driver', label: 'Driver Cabin', badge: '🧭' },
  { type: 'door', label: 'Boarding Door', badge: '🚪' },
  { type: 'emergency_exit', label: 'Emergency Exit', badge: '🚨' },
  { type: 'aisle', label: 'Aisle', badge: '║' },
  { type: 'space', label: 'Custom Space', badge: '▫️' },
  { type: 'erase', label: 'Delete Cell', badge: '🗑️' },
];

export function generatePresetCells(
  preset: string,
  rowsCount = 9,
  enableUpper = false
): {
  rows: number;
  cols: number;
  hasUpperDeck: boolean;
  seats: BusSeatCell[];
} {
  const rows = Math.max(4, Math.min(16, rowsCount));
  const cols =
    preset === '1+1' ? 3 : preset === '2+1' || preset === '2+1 Sleeper' ? 4 : 5;
  const aisleCol = cols === 3 ? 1 : 2;
  const hasUpperDeck = preset === '2+1 Sleeper' ? true : enableUpper;
  const cells: BusSeatCell[] = [];

  if (preset !== 'blank') {
    cells.push({
      id: 'cell-lower-0-0',
      deck: 'lower',
      row: 0,
      col: 0,
      cellType: 'door',
    });
    cells.push({
      id: `cell-lower-0-${cols - 1}`,
      deck: 'lower',
      row: 0,
      col: cols - 1,
      cellType: 'driver',
    });
  }

  const letters = ['A', 'B', 'C', 'D', 'E'];
  if (preset !== 'blank') {
    for (let r = 1; r <= rows; r++) {
      let li = 0;
      for (let c = 0; c < cols; c++) {
        if (c === aisleCol) {
          cells.push({
            id: `cell-lower-${r}-${c}`,
            deck: 'lower',
            row: r,
            col: c,
            cellType: 'aisle',
          });
          continue;
        }
        const isWindow = c === 0 || c === cols - 1;
        const cellType: BusCellType =
          preset === '2+1 Sleeper'
            ? 'sleeper_single'
            : preset === '2+1' || preset === '1+1'
              ? 'semi_sleeper'
              : 'seat';
        const seatNumber =
          preset === '2+1 Sleeper' ? `L${r}${letters[li]}` : `${r}${letters[li]}`;
        li++;
        cells.push({
          id: `cell-lower-${r}-${c}`,
          deck: 'lower',
          row: r,
          col: c,
          cellType,
          seatNumber,
          seatType:
            preset === '2+1 Sleeper'
              ? 'lower_berth'
              : preset === '1+1'
                ? 'recliner'
                : isWindow
                  ? 'window'
                  : 'aisle',
          isWindow,
          defaultMultiplier: r <= 2 ? 1.1 : isWindow ? 1.05 : 1,
        });
      }
    }
  }

  if (hasUpperDeck && preset !== 'blank') {
    for (let r = 1; r <= rows; r++) {
      let li = 0;
      for (let c = 0; c < cols; c++) {
        if (c === aisleCol) {
          cells.push({
            id: `cell-upper-${r}-${c}`,
            deck: 'upper',
            row: r,
            col: c,
            cellType: 'aisle',
          });
          continue;
        }
        const isWindow = c === 0 || c === cols - 1;
        const seatNumber = `U${r}${letters[li]}`;
        li++;
        cells.push({
          id: `cell-upper-${r}-${c}`,
          deck: 'upper',
          row: r,
          col: c,
          cellType: 'sleeper_single',
          seatNumber,
          seatType: 'upper_berth',
          isWindow,
          defaultMultiplier: isWindow ? 1.15 : 1.1,
        });
      }
    }
  }

  return { rows, cols, hasUpperDeck, seats: cells };
}

export const BusDesigner: React.FC<Props> = ({
  operator,
  buses,
  seatTemplates,
  currency,
  onRefresh,
  onNotice,
  onBusSaved,
}) => {
  const initialLayout = useMemo(() => generatePresetCells('2+2', 9, false), []);

  const [editingBusId, setEditingBusId] = useState<string | null>(null);
  const [busName, setBusName] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [category, setCategory] = useState<RegisteredBus['category']>('Executive Coach');
  const [acType, setAcType] = useState<'AC' | 'Non-AC'>('AC');
  const [coachType, setCoachType] = useState<RegisteredBus['coachType']>('Seater');
  const [layoutPreset, setLayoutPreset] = useState('2+2');
  const [hasUpperDeck, setHasUpperDeck] = useState(false);
  const [rows, setRows] = useState(initialLayout.rows);
  const [cols, setCols] = useState(initialLayout.cols);
  const [seats, setSeats] = useState<BusSeatCell[]>(initialLayout.seats);
  const [amenities, setAmenities] = useState<string[]>(
    operator?.amenities?.length ? operator.amenities : ['Wi-Fi', 'AC', 'USB-C Power', 'Live GPS']
  );
  const [images, setImages] = useState<string[]>([]);
  const [imageUrlInput, setImageUrlInput] = useState('');

  // Designer UI State
  const [activeDeck, setActiveDeck] = useState<'lower' | 'upper'>('lower');
  const [activeTool, setActiveTool] = useState<BusCellType | 'select' | 'erase'>('select');
  const [selectedCellId, setSelectedCellId] = useState<string | null>(null);
  const [dragCellId, setDragCellId] = useState<string | null>(null);
  const [dragToolType, setDragToolType] = useState<BusCellType | null>(null);
  const [templateName, setTemplateName] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const selectedCell = useMemo(
    () => seats.find((s) => s.id === selectedCellId) || null,
    [seats, selectedCellId]
  );

  const bookableCount = useMemo(
    () => seats.filter((c) => isBookable(c.cellType) && (c.seatNumber || '').trim()).length,
    [seats]
  );

  const deckCount = useMemo(
    () => ({
      lower: seats.filter((c) => c.deck === 'lower' && isBookable(c.cellType)).length,
      upper: seats.filter((c) => c.deck === 'upper' && isBookable(c.cellType)).length,
    }),
    [seats]
  );

  const nextSeatNumber = (deck: 'lower' | 'upper', currentSeats: BusSeatCell[]) => {
    const existing = new Set(currentSeats.map((s) => s.seatNumber).filter(Boolean));
    const prefix = hasUpperDeck ? (deck === 'upper' ? 'U' : 'L') : '';
    let n = 1;
    while (existing.has(`${prefix}${n}`) && n < 200) n++;
    return `${prefix}${n}`;
  };

  const resetFormNew = () => {
    const preset = generatePresetCells('2+2', 9, false);
    setEditingBusId(null);
    setBusName('');
    setRegistrationNumber('');
    setCategory('Executive Coach');
    setAcType('AC');
    setCoachType('Seater');
    setLayoutPreset('2+2');
    setHasUpperDeck(false);
    setRows(preset.rows);
    setCols(preset.cols);
    setSeats(preset.seats);
    setImages([]);
    setActiveDeck('lower');
    setSelectedCellId(null);
  };

  const loadBusForEdit = (bus: RegisteredBus) => {
    setEditingBusId(bus.id);
    setBusName(bus.busName);
    setRegistrationNumber(bus.registrationNumber);
    setCategory(bus.category);
    setAcType(bus.acType);
    setCoachType(bus.coachType);
    setLayoutPreset(bus.layoutPreset || 'custom');
    setHasUpperDeck(bus.hasUpperDeck);
    setRows(bus.rows);
    setCols(bus.cols);
    setSeats(bus.seats.map((c) => ({ ...c })));
    setAmenities([...bus.amenities]);
    setImages([...bus.images]);
    setActiveDeck('lower');
    setSelectedCellId(null);
  };

  const applyPreset = (preset: string) => {
    const res = generatePresetCells(preset, preset === '2+1 Sleeper' ? 6 : rows, hasUpperDeck);
    setLayoutPreset(preset);
    setRows(res.rows);
    setCols(res.cols);
    setHasUpperDeck(res.hasUpperDeck);
    setSeats(res.seats);
    setActiveDeck('lower');
    if (preset === '2+1 Sleeper') {
      setCategory('AC Sleeper');
      setCoachType('Sleeper');
    } else if (preset === '2+1' || preset === '1+1') {
      setCoachType('Semi-Sleeper');
    } else if (preset === '2+2') {
      setCoachType('Seater');
    }
    setSelectedCellId(null);
  };

  const placeOrEditCell = (
    deck: 'lower' | 'upper',
    r: number,
    c: number,
    forcedType?: BusCellType | 'erase'
  ) => {
    const mode = forcedType ?? activeTool;
    const existing = seats.find((s) => s.deck === deck && s.row === r && s.col === c);

    if (mode === 'select') {
      if (existing) setSelectedCellId(existing.id);
      return;
    }

    if (mode === 'erase') {
      if (existing) {
        setSeats((prev) => prev.filter((s) => s.id !== existing.id));
        if (selectedCellId === existing.id) setSelectedCellId(null);
      }
      return;
    }

    const isWindow = c === 0 || c === cols - 1;
    const newId = `cell-${deck}-${r}-${c}`;
    const cellType = mode;
    const bookable = isBookable(cellType);

    setSeats((prev) => {
      const filtered = prev.filter((s) => !(s.deck === deck && s.row === r && s.col === c));
      const seatNumber = bookable
        ? existing?.seatNumber || nextSeatNumber(deck, filtered)
        : undefined;
      const seatType: SeatType | undefined = bookable
        ? cellType === 'sleeper_single' || cellType === 'sleeper_double'
          ? deck === 'upper'
            ? 'upper_berth'
            : 'lower_berth'
          : isWindow
            ? 'window'
            : 'aisle'
        : undefined;
      const newCell: BusSeatCell = {
        id: newId,
        deck,
        row: r,
        col: c,
        rowSpan: cellType === 'sleeper_single' || cellType === 'sleeper_double' ? 1 : undefined,
        colSpan: cellType === 'sleeper_double' ? 2 : 1,
        cellType,
        seatNumber,
        seatType,
        isWindow,
        defaultMultiplier:
          cellType === 'sleeper_double'
            ? 1.5
            : cellType === 'sleeper_single'
              ? 1.25
              : r <= 2
                ? 1.1
                : 1,
      };
      return [...filtered, newCell];
    });
    setSelectedCellId(newId);
    setLayoutPreset('custom');
  };

  const handleCellDrop = (targetDeck: 'lower' | 'upper', targetRow: number, targetCol: number) => {
    if (dragToolType) {
      placeOrEditCell(targetDeck, targetRow, targetCol, dragToolType);
      setDragToolType(null);
      return;
    }
    if (!dragCellId) return;
    const dragged = seats.find((s) => s.id === dragCellId);
    setDragCellId(null);
    if (!dragged) return;
    if (dragged.deck === targetDeck && dragged.row === targetRow && dragged.col === targetCol) {
      return;
    }

    setSeats((prev) => {
      const targetExisting = prev.find(
        (s) => s.deck === targetDeck && s.row === targetRow && s.col === targetCol
      );
      return prev.map((item) => {
        if (item.id === dragged.id) {
          return {
            ...item,
            deck: targetDeck,
            row: targetRow,
            col: targetCol,
            isWindow: targetCol === 0 || targetCol === cols - 1,
          };
        }
        if (targetExisting && item.id === targetExisting.id) {
          return {
            ...item,
            deck: dragged.deck,
            row: dragged.row,
            col: dragged.col,
            isWindow: dragged.col === 0 || dragged.col === cols - 1,
          };
        }
        return item;
      });
    });
    setLayoutPreset('custom');
  };

  const autoNumberAllSeats = () => {
    let lowerIdx = 1;
    let upperIdx = 1;
    const sorted = [...seats].sort((a, b) => {
      if (a.deck !== b.deck) return a.deck === 'lower' ? -1 : 1;
      if (a.row !== b.row) return a.row - b.row;
      return a.col - b.col;
    });
    const renumbered = sorted.map((c) => {
      if (!isBookable(c.cellType)) return c;
      if (c.deck === 'upper') {
        const sn = `U${upperIdx++}`;
        return { ...c, seatNumber: sn };
      }
      const sn = hasUpperDeck ? `L${lowerIdx++}` : `${lowerIdx++}`;
      return { ...c, seatNumber: sn };
    });
    setSeats(renumbered);
    onNotice('Auto-numbered all passenger seats sequentially.');
  };

  const handleSaveBus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!busName.trim() || !registrationNumber.trim()) {
      onNotice('Enter bus name and registration number first.');
      return;
    }
    setSaving(true);
    try {
      const payload: Partial<RegisteredBus> = {
        busName: busName.trim(),
        registrationNumber: registrationNumber.trim().toUpperCase(),
        category,
        acType,
        coachType,
        layoutPreset,
        hasUpperDeck,
        rows,
        cols,
        upperRows: hasUpperDeck ? rows : undefined,
        upperCols: hasUpperDeck ? cols : undefined,
        amenities,
        images,
        seats,
      };
      const res = editingBusId
        ? await webApi.updateBus(editingBusId, payload)
        : await webApi.registerBus(payload);
      onNotice(
        `${editingBusId ? 'Updated' : 'Registered'} vehicle ${res.bus.busName} (${res.bus.registrationNumber}) with ${res.bus.totalSeats} seats.`
      );
      await onRefresh();
      if (onBusSaved) onBusSaved(res.bus);
      if (!editingBusId) setEditingBusId(res.bus.id);
    } catch (err) {
      onNotice((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTemplate = async () => {
    if (!templateName.trim()) {
      onNotice('Enter a template name first.');
      return;
    }
    try {
      await webApi.saveSeatTemplate({
        name: templateName.trim(),
        layoutPreset,
        hasUpperDeck,
        rows,
        cols,
        upperRows: hasUpperDeck ? rows : undefined,
        upperCols: hasUpperDeck ? cols : undefined,
        totalSeats: bookableCount,
        seats,
      });
      setTemplateName('');
      onNotice(`Saved reusable seat template "${templateName.trim()}".`);
      await onRefresh();
    } catch (err) {
      onNotice((err as Error).message);
    }
  };

  const handleImageUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImages((prev) => [...prev.slice(0, 4), reader.result as string]);
      }
    };
    reader.readAsDataURL(file);
  };

  const gridRows = Array.from({ length: rows + 1 }, (_, i) => i);
  const gridCols = Array.from({ length: cols }, (_, i) => i);

  const cellDisplay = (cell: BusSeatCell) => {
    switch (cell.cellType) {
      case 'driver':
        return { label: 'Driver', icon: '🧭', cls: 'cell-driver' };
      case 'door':
        return { label: 'Door', icon: '🚪', cls: 'cell-door' };
      case 'emergency_exit':
        return { label: 'Exit', icon: '🚨', cls: 'cell-exit' };
      case 'aisle':
        return { label: 'Aisle', icon: '', cls: 'cell-aisle' };
      case 'space':
        return { label: 'Space', icon: '', cls: 'cell-space' };
      case 'sleeper_double':
        return {
          label: cell.seatNumber || 'DB',
          icon: '🛌',
          cls: 'cell-seat cell-sleeper-double',
        };
      case 'sleeper_single':
        return {
          label: cell.seatNumber || 'SB',
          icon: '🛏️',
          cls: 'cell-seat cell-sleeper',
        };
      case 'semi_sleeper':
        return {
          label: cell.seatNumber || 'SS',
          icon: '🛋️',
          cls: 'cell-seat cell-semi',
        };
      default:
        return {
          label: cell.seatNumber || 'S',
          icon: '💺',
          cls: 'cell-seat',
        };
    }
  };

  return (
    <div className="dash-stack">
      {/* Top: Registered Bus Registry List */}
      <div className="card">
        <div className="toolbar-line">
          <div>
            <h3>Registered Fleet &amp; Bus Registry ({buses.length})</h3>
            <p className="muted">
              Register each vehicle once with its exact deck, seats, berths &amp; amenities. Reuse it across routes and trips.
            </p>
          </div>
          <button type="button" className="btn-primary" onClick={resetFormNew}>
            <Plus size={14} style={{ verticalAlign: 'middle', marginRight: 4 }} />
            New Vehicle Configuration
          </button>
        </div>

        {buses.length === 0 ? (
          <div className="empty-box">
            <BusIcon size={28} color="#64748B" />
            <div>
              <strong>No buses registered yet</strong>
              <p className="muted">
                Configure your first vehicle below using the Visual Seat Layout Designer.
              </p>
            </div>
          </div>
        ) : (
          <div className="bus-registry-grid">
            {buses.map((b) => (
              <div
                key={b.id}
                className={`bus-reg-card ${editingBusId === b.id ? 'active' : ''}`}
              >
                <div className="bus-photo-banner">
                  {b.images?.[0] ? (
                    <img src={b.images[0]} alt={b.busName} />
                  ) : (
                    <div style={{ textAlign: 'center', color: '#99F6E4' }}>
                      <BusIcon size={34} />
                      <div style={{ fontSize: 11, fontWeight: 700, marginTop: 4, letterSpacing: '0.06em' }}>
                        {b.category.toUpperCase()}
                      </div>
                    </div>
                  )}
                  <span className="bus-plate-tag">{b.registrationNumber}</span>
                </div>

                <div className="toolbar-line">
                  <div>
                    <strong style={{ fontSize: 15 }}>{b.busName}</strong>
                    <div className="muted">{b.category}</div>
                  </div>
                  <span className="pill green num">{b.totalSeats} Seats</span>
                </div>
                <div className="chip-row">
                  <span className="pill">{b.acType}</span>
                  <span className="pill">{b.coachType}</span>
                  <span className="pill teal">{b.layoutPreset}</span>
                  {b.hasUpperDeck && <span className="pill amber">Upper + Lower Deck</span>}
                </div>
                {b.amenities?.length > 0 && (
                  <div className="muted" style={{ fontSize: 11.5 }}>
                    {b.amenities.slice(0, 4).join(' • ')}
                    {b.amenities.length > 4 ? ` +${b.amenities.length - 4}` : ''}
                  </div>
                )}
                <div className="action-cell" style={{ marginTop: 'auto', paddingTop: 4 }}>
                  <button
                    type="button"
                    className="btn-outline"
                    style={{ flex: 1 }}
                    onClick={() => loadBusForEdit(b)}
                  >
                    <Edit3 size={12} /> Edit Layout
                  </button>
                  <button
                    type="button"
                    className="btn-outline"
                    onClick={() => {
                      loadBusForEdit(b);
                      setEditingBusId(null);
                      setBusName(`${b.busName} Copy`);
                      setRegistrationNumber(`${b.registrationNumber}-2`);
                    }}
                  >
                    <Copy size={12} /> Clone
                  </button>
                  <button
                    type="button"
                    className="btn-sm red"
                    onClick={async () => {
                      if (!window.confirm(`Delete bus ${b.busName} (${b.registrationNumber})?`)) {
                        return;
                      }
                      await webApi.deleteBus(b.id);
                      if (editingBusId === b.id) resetFormNew();
                      onNotice(`Deleted ${b.busName} (${b.registrationNumber}).`);
                      await onRefresh();
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Main Vehicle Details + Visual Bus Seat Designer */}
      <form className="card form-card" onSubmit={handleSaveBus}>
        <div className="toolbar-line">
          <div>
            <h3>
              {editingBusId
                ? `Editing Vehicle: ${busName} (${registrationNumber})`
                : 'Register Bus & Design Visual Seat Layout'}
            </h3>
            <p className="muted">
              Click or drag-and-drop seats, berths, driver, doors, exits &amp; aisles directly into the bus grid.
            </p>
          </div>
          <div className="toolbar-right">
            <button
              type="button"
              className="btn-outline"
              onClick={() => setPreviewOpen(!previewOpen)}
            >
              <Eye size={14} /> {previewOpen ? 'Back to Editor' : 'Preview Passenger View'}
            </button>
            <button type="submit" className="btn-primary" disabled={saving}>
              <Save size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
              {saving ? 'Saving...' : editingBusId ? 'Update Bus Config' : 'Save Bus Configuration'}
            </button>
          </div>
        </div>

        {/* Step A: Vehicle Specs */}
        <div className="three-col">
          <div>
            <label className="mini-label">Bus Name / Model *</label>
            <input
              placeholder="e.g. Najd Royal Sleeper"
              value={busName}
              onChange={(e) => setBusName(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="mini-label">Registration / Plate Number *</label>
            <input
              placeholder="e.g. KSA-4421"
              value={registrationNumber}
              onChange={(e) => setRegistrationNumber(e.target.value.toUpperCase())}
              required
            />
          </div>
          <div>
            <label className="mini-label">Bus Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as RegisteredBus['category'])}
            >
              <option value="Executive Coach">Executive Coach</option>
              <option value="Luxury Express">Luxury Express</option>
              <option value="AC Sleeper">AC Sleeper</option>
              <option value="Semi-Sleeper">Semi-Sleeper</option>
              <option value="Standard AC">Standard AC</option>
            </select>
          </div>
          <div>
            <label className="mini-label">AC / Climate</label>
            <select
              value={acType}
              onChange={(e) => setAcType(e.target.value as 'AC' | 'Non-AC')}
            >
              <option value="AC">AC Coach</option>
              <option value="Non-AC">Non-AC Coach</option>
            </select>
          </div>
          <div>
            <label className="mini-label">Coach Berth Type</label>
            <select
              value={coachType}
              onChange={(e) =>
                setCoachType(e.target.value as RegisteredBus['coachType'])
              }
            >
              <option value="Seater">Seater</option>
              <option value="Semi-Sleeper">Semi-Sleeper</option>
              <option value="Sleeper">Sleeper</option>
              <option value="Seater+Sleeper">Seater + Sleeper Hybrid</option>
            </select>
          </div>
          <div>
            <label className="mini-label">Calculated Total Capacity</label>
            <div className="capacity-readout">
              <strong>{bookableCount} seats</strong>
              {hasUpperDeck && (
                <span>
                  ({deckCount.lower} Lower • {deckCount.upper} Upper)
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Amenities & Images */}
        <div className="row-2">
          <div>
            <label className="mini-label">Vehicle Amenities</label>
            <div className="chip-row">
              {BUS_AMENITIES.map((am) => {
                const active = amenities.includes(am);
                return (
                  <button
                    type="button"
                    key={am}
                    className={`chip ${active ? 'active' : ''}`}
                    onClick={() =>
                      setAmenities((prev) =>
                        active ? prev.filter((x) => x !== am) : [...prev, am]
                      )
                    }
                  >
                    {active && <Check size={11} style={{ marginRight: 3 }} />}
                    {am}
                  </button>
                );
              })}
            </div>
          </div>
          <div>
            <label className="mini-label">Bus Photos (URL or Upload)</label>
            <div className="inline-edit">
              <input
                placeholder="Paste image URL (https://...)"
                value={imageUrlInput}
                onChange={(e) => setImageUrlInput(e.target.value)}
              />
              <button
                type="button"
                onClick={() => {
                  if (imageUrlInput.trim()) {
                    setImages((prev) => [...prev.slice(0, 4), imageUrlInput.trim()]);
                    setImageUrlInput('');
                  }
                }}
              >
                Add
              </button>
              <label className="btn-outline" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <ImagePlus size={14} /> Upload
                <input
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => handleImageUpload(e.target.files?.[0])}
                />
              </label>
            </div>
            {images.length > 0 && (
              <div className="thumb-row">
                {images.map((src, idx) => (
                  <div key={idx} className="thumb-box">
                    <img src={src} alt={`Bus ${idx + 1}`} />
                    <button
                      type="button"
                      onClick={() => setImages((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Step B: Designer Controls Bar */}
        <div className="designer-toolbar">
          <div className="chip-row">
            <strong style={{ fontSize: 12, alignSelf: 'center', marginRight: 4 }}>
              Presets:
            </strong>
            {['2+2', '2+1', '1+1', '2+1 Sleeper', 'blank'].map((preset) => (
              <button
                type="button"
                key={preset}
                className={`chip ${layoutPreset === preset ? 'active' : ''}`}
                onClick={() => applyPreset(preset)}
              >
                {preset === 'blank' ? 'Custom Blank' : preset}
              </button>
            ))}
          </div>

          <div className="chip-row">
            <label className="dim-control">
              Rows:
              <input
                type="number"
                min={1}
                max={16}
                value={rows}
                onChange={(e) => setRows(Math.max(1, Math.min(16, Number(e.target.value) || 6)))}
              />
            </label>
            <label className="dim-control">
              Cols:
              <input
                type="number"
                min={2}
                max={7}
                value={cols}
                onChange={(e) => setCols(Math.max(2, Math.min(7, Number(e.target.value) || 5)))}
              />
            </label>
            <label className="check-line">
              <input
                type="checkbox"
                checked={hasUpperDeck}
                onChange={(e) => {
                  const val = e.target.checked;
                  setHasUpperDeck(val);
                  if (!val) setActiveDeck('lower');
                }}
                style={{ width: 'auto' }}
              />
              <span>
                <Layers size={13} style={{ verticalAlign: 'middle' }} /> Upper Deck
              </span>
            </label>
            <button type="button" className="btn-outline" onClick={autoNumberAllSeats}>
              <Sparkles size={13} /> Auto-Number
            </button>
          </div>
        </div>

        {/* Reusable Templates Bar */}
        <div className="template-bar">
          <div className="inline-edit" style={{ maxWidth: 360 }}>
            <input
              placeholder="Save layout as reusable template..."
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
            />
            <button type="button" onClick={handleSaveTemplate}>
              Save Template
            </button>
          </div>
          {seatTemplates.length > 0 && (
            <div className="chip-row">
              <FolderOpen size={14} color="#64748B" />
              <span className="muted">Load Template:</span>
              {seatTemplates.map((tpl) => (
                <div key={tpl.id} className="tpl-chip">
                  <button
                    type="button"
                    onClick={() => {
                      setLayoutPreset(tpl.layoutPreset);
                      setHasUpperDeck(tpl.hasUpperDeck);
                      setRows(tpl.rows);
                      setCols(tpl.cols);
                      setSeats(tpl.seats.map((c) => ({ ...c })));
                      setActiveDeck('lower');
                      onNotice(`Loaded template "${tpl.name}" (${tpl.totalSeats} seats).`);
                    }}
                  >
                    {tpl.name} ({tpl.totalSeats})
                  </button>
                  <button
                    type="button"
                    className="tpl-del"
                    onClick={async () => {
                      await webApi.deleteSeatTemplate(tpl.id);
                      await onRefresh();
                    }}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Step C: Interactive Palette + Coach Canvas + Inspector */}
        {previewOpen ? (
          <div className="preview-box">
            <h4>Passenger Booking Preview ({busName || 'New Bus'})</h4>
            <div className={hasUpperDeck ? 'row-2' : ''}>
              {(['lower', ...(hasUpperDeck ? ['upper'] : [])] as ('lower' | 'upper')[]).map(
                (dk) => (
                  <div key={dk} className="bus-chassis">
                    <div className="bus-windshield" />
                    <div className="bus-cabin-head">
                      <span>{dk === 'upper' ? 'UPPER DECK' : 'LOWER DECK'}</span>
                      <span>Front Cabin</span>
                    </div>
                    <div
                      className="bus-grid"
                      style={{ gridTemplateColumns: `repeat(${cols}, minmax(52px, 1fr))` }}
                    >
                      {gridRows.map((r) =>
                        gridCols.map((c) => {
                          const cell = seats.find(
                            (s) => s.deck === dk && s.row === r && s.col === c
                          );
                          if (!cell || cell.cellType === 'aisle' || cell.cellType === 'space') {
                            return <div key={`${dk}-${r}-${c}`} className="grid-empty-slot" />;
                          }
                          const d = cellDisplay(cell);
                          return (
                            <div key={`${dk}-${r}-${c}`} className={`seat-tile ${d.cls}`}>
                              <span>{d.icon}</span>
                              <strong>{d.label}</strong>
                              {cell.defaultPrice ? (
                                <small>
                                  {currency} {cell.defaultPrice}
                                </small>
                              ) : null}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )
              )}
            </div>
          </div>
        ) : (
          <div className="designer-workspace">
            {/* Left Palette */}
            <div className="designer-palette">
              <strong className="mini-label">Tools &amp; Bus Elements (Click or Drag)</strong>
              <div className="palette-list">
                {TOOL_PALETTE.map((tool) => (
                  <button
                    type="button"
                    key={tool.type}
                    draggable={tool.type !== 'select' && tool.type !== 'erase'}
                    onDragStart={() => {
                      if (tool.type !== 'select' && tool.type !== 'erase') {
                        setDragToolType(tool.type);
                      }
                    }}
                    className={`palette-btn ${activeTool === tool.type ? 'active' : ''}`}
                    onClick={() => setActiveTool(tool.type)}
                  >
                    <span>{tool.badge}</span>
                    <span>{tool.label}</span>
                  </button>
                ))}
              </div>
              <p className="muted" style={{ fontSize: 11, marginTop: 8 }}>
                Tip: Drag any existing seat onto another cell to swap/move positions.
              </p>
            </div>

            {/* Center Bus Grid */}
            <div className="designer-canvas">
              {hasUpperDeck && (
                <div className="deck-tabs">
                  <button
                    type="button"
                    className={`chip ${activeDeck === 'lower' ? 'active' : ''}`}
                    onClick={() => setActiveDeck('lower')}
                  >
                    Lower Deck ({deckCount.lower} seats)
                  </button>
                  <button
                    type="button"
                    className={`chip ${activeDeck === 'upper' ? 'active' : ''}`}
                    onClick={() => setActiveDeck('upper')}
                  >
                    Upper Deck ({deckCount.upper} seats)
                  </button>
                </div>
              )}

              <div className="chip-row">
                <span className="pill green">Seater</span>
                <span className="pill teal">Semi-Sleeper</span>
                <span className="pill indigo">Single/Double Sleeper</span>
                <span className="pill amber">Boarding Door</span>
                <span className="pill red">Emergency Exit</span>
              </div>

              <div className="bus-chassis">
                <div className="bus-windshield" />
                <div className="bus-cabin-head">
                  <span>
                    <DoorOpen size={14} style={{ verticalAlign: 'middle' }} /> Front Cabin ({activeDeck.toUpperCase()})
                  </span>
                  <span>
                    <ArrowRightLeft size={13} style={{ verticalAlign: 'middle' }} /> Row 0 = Door / Driver
                  </span>
                </div>

                <div
                  className="bus-grid"
                  style={{ gridTemplateColumns: `repeat(${cols}, minmax(56px, 1fr))` }}
                >
                  {gridRows.map((r) =>
                    gridCols.map((c) => {
                      const cell = seats.find(
                        (s) => s.deck === activeDeck && s.row === r && s.col === c
                      );
                      const d = cell ? cellDisplay(cell) : null;
                      const isSel = Boolean(cell && cell.id === selectedCellId);
                      return (
                        <div
                          key={`${activeDeck}-${r}-${c}`}
                          draggable={Boolean(cell)}
                          onDragStart={() => {
                            if (cell) setDragCellId(cell.id);
                          }}
                          onDragOver={(ev) => ev.preventDefault()}
                          onDrop={(ev) => {
                            ev.preventDefault();
                            handleCellDrop(activeDeck, r, c);
                          }}
                          onClick={() => placeOrEditCell(activeDeck, r, c)}
                          className={`grid-cell ${d ? d.cls : 'cell-empty'} ${isSel ? 'selected' : ''}`}
                          title={
                            cell?.seatNumber
                              ? `Seat ${cell.seatNumber} (${cell.seatType || cell.cellType})`
                              : `Row ${r}, Col ${c + 1}`
                          }
                        >
                          {d ? (
                            <>
                              <span className="cell-icon">{d.icon}</span>
                              <strong className="cell-lbl">{d.label}</strong>
                              {cell?.defaultPrice ? (
                                <small className="cell-price">
                                  {currency} {cell.defaultPrice}
                                </small>
                              ) : null}
                            </>
                          ) : (
                            <span className="cell-coord">
                              R{r}C{c + 1}
                            </span>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            {/* Right Cell Inspector */}
            <div className="designer-inspector">
              <strong className="mini-label">Selected Element Inspector</strong>
              {!selectedCell ? (
                <div className="empty-box" style={{ padding: 14 }}>
                  <ShieldAlert size={18} color="#64748B" />
                  <span className="muted">
                    Click any seat or element in the bus grid to edit its seat number, type, span, or default price.
                  </span>
                </div>
              ) : (
                <div className="form-card" style={{ gap: 10 }}>
                  <div>
                    <span className="pill">{selectedCell.deck.toUpperCase()} DECK</span>{' '}
                    <span className="pill">
                      Row {selectedCell.row}, Col {selectedCell.col + 1}
                    </span>
                  </div>

                  <div>
                    <label className="mini-label">Element Type</label>
                    <select
                      value={selectedCell.cellType}
                      onChange={(e) => {
                        const ct = e.target.value as BusCellType;
                        setSeats((prev) =>
                          prev.map((s) =>
                            s.id === selectedCell.id
                              ? {
                                  ...s,
                                  cellType: ct,
                                  seatNumber: isBookable(ct)
                                    ? s.seatNumber || nextSeatNumber(s.deck, prev)
                                    : undefined,
                                }
                              : s
                          )
                        );
                      }}
                    >
                      <option value="seat">Passenger Seat</option>
                      <option value="semi_sleeper">Semi-Sleeper</option>
                      <option value="sleeper_single">Single Sleeper Berth</option>
                      <option value="sleeper_double">Double Sleeper Berth</option>
                      <option value="driver">Driver Position</option>
                      <option value="door">Boarding Door</option>
                      <option value="emergency_exit">Emergency Exit</option>
                      <option value="aisle">Aisle</option>
                      <option value="space">Custom Space</option>
                    </select>
                  </div>

                  {isBookable(selectedCell.cellType) && (
                    <>
                      <div>
                        <label className="mini-label">Seat / Berth Number</label>
                        <input
                          value={selectedCell.seatNumber || ''}
                          onChange={(e) => {
                            const val = e.target.value.toUpperCase();
                            setSeats((prev) =>
                              prev.map((s) =>
                                s.id === selectedCell.id ? { ...s, seatNumber: val } : s
                              )
                            );
                          }}
                        />
                      </div>
                      <div>
                        <label className="mini-label">Seat Category</label>
                        <select
                          value={selectedCell.seatType || 'standard'}
                          onChange={(e) => {
                            const val = e.target.value as SeatType;
                            setSeats((prev) =>
                              prev.map((s) =>
                                s.id === selectedCell.id ? { ...s, seatType: val } : s
                              )
                            );
                          }}
                        >
                          <option value="window">Window</option>
                          <option value="aisle">Aisle</option>
                          <option value="recliner">Recliner / Premium</option>
                          <option value="standard">Standard</option>
                          <option value="lower_berth">Lower Berth</option>
                          <option value="upper_berth">Upper Berth</option>
                          <option value="sleeper">Sleeper</option>
                        </select>
                      </div>
                      <div>
                        <label className="mini-label">
                          Default Price Override ({currency}) — optional
                        </label>
                        <input
                          type="number"
                          placeholder="Leave blank to use trip fare"
                          value={selectedCell.defaultPrice ?? ''}
                          onChange={(e) => {
                            const val = e.target.value ? Number(e.target.value) : undefined;
                            setSeats((prev) =>
                              prev.map((s) =>
                                s.id === selectedCell.id ? { ...s, defaultPrice: val } : s
                              )
                            );
                          }}
                        />
                      </div>
                    </>
                  )}

                  <button
                    type="button"
                    className="btn-sm red"
                    onClick={() => {
                      setSeats((prev) => prev.filter((s) => s.id !== selectedCell.id));
                      setSelectedCellId(null);
                    }}
                  >
                    <Trash2 size={12} /> Remove This Cell
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </form>
    </div>
  );
};
