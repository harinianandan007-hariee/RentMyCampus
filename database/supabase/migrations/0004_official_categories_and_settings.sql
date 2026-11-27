-- RentMyCampus (MSAJCE) — 0004_official_categories_and_settings.sql
-- Seeds the 17 official RentMyCampus catalogue sections and configurable printing/delivery settings.
-- NOTE: Official product rows, prices, stock quantities, and 10 official combo kits are NOT invented here;
-- import the official RentMyCampus product seed file or add via the Admin Portal.

INSERT INTO public.categories (slug, name, section_number, description, is_stationery, display_order)
VALUES
  ('engineering-graphics-drawing', 'Engineering Graphics and Drawing Equipment', 1, 'Drawing boards, mini drafters, compasses, dividers, set squares, protractors, and drawing sheets.', false, 1),
  ('graph-papers', 'Graph Papers', 2, 'Standard engineering millimeter, semi-log, and polar graph sheets.', true, 2),
  ('calculators', 'Calculators', 3, 'Scientific and engineering calculators approved for university examinations.', false, 3),
  ('engineering-lab-equipment', 'Engineering and Laboratory Equipment', 4, 'Lab coats, vernier calipers, micrometers, and departmental lab instruments.', false, 4),
  ('arduino-iot', 'Arduino and IoT', 5, 'Arduino boards, ESP modules, microcontrollers, and IoT starter hardware.', false, 5),
  ('electronics-ece-components', 'Electronics and ECE Components', 6, 'Resistors, capacitors, diodes, LEDs, transistors, ICs, IC sockets, relays, and breadboards.', false, 6),
  ('robotics-project-kits', 'Robotics and Project Kits', 7, 'Motor drivers, DC/servo motors, chassis assemblies, and project kits.', false, 7),
  ('electronics-tools', 'Electronics Tools', 8, 'Digital multimeters, soldering irons, wire strippers, and jumper wires.', false, 8),
  ('notebooks-academic-supplies', 'Notebooks and Academic Supplies', 9, 'Engineering record notebooks, observation books, and ruled academic notebooks.', true, 9),
  ('writing-supplies', 'Writing Supplies', 10, 'Ballpoint, gel, micro-tip technical pens, mechanical pencils, and leads.', true, 10),
  ('mathematical-drawing-supplies', 'Mathematical and Drawing Supplies', 11, 'Geometry boxes, precision scales, French curves, and drafting templates.', true, 11),
  ('paper-printing-supplies', 'Paper and Printing Supplies', 12, 'A4 and A3 sheets, bond sheets, and technical drafting paper packs.', true, 12),
  ('files-folders', 'Files and Folders', 13, 'Lab record files, stick files, project report folders, and document sleeves.', true, 13),
  ('office-supplies', 'Office Supplies', 14, 'Glue, tape, staplers, clips, sticky notes, and desk essentials.', true, 14),
  ('art-craft-supplies', 'Art and Craft Supplies', 15, 'Model-making boards, cutters, adhesives, and architectural craft items.', true, 15),
  ('exam-essentials', 'Exam Essentials', 16, 'Transparent exam pouches, clipboards, non-programmable calculators, and pen packs.', true, 16),
  ('official-combo-kits', 'Official Combo Kits', 17, 'Curated 10 official RentMyCampus engineering & semester combo kits.', false, 17)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  section_number = EXCLUDED.section_number,
  description = EXCLUDED.description,
  is_stationery = EXCLUDED.is_stationery,
  display_order = EXCLUDED.display_order;

INSERT INTO public.system_settings (key, value, description)
VALUES
  (
    'printing_rates',
    '{"bw_a4_single": 2, "bw_a4_double": 3, "color_a4_single": 8, "color_a4_double": 14, "bw_a3_single": 5, "color_a3_single": 15, "binding_spiral": 30, "binding_soft": 50, "binding_hard": 120, "lab_record_surcharge": 10}'::jsonb,
    'Admin-editable printing & binding rates in INR'
  ),
  (
    'delivery_policy',
    '{"delivery_fee": 0, "currency": "INR", "campus": "Mohamed Sathak A.J. College of Engineering (MSAJCE), Chennai", "free_delivery_label": "FREE DELIVERY (₹0)"}'::jsonb,
    'Campus delivery policy — always ₹0 free delivery'
  )
ON CONFLICT (key) DO NOTHING;
