import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MapPin,
  Package,
  ShieldAlert,
  Sparkles,
  Truck,
} from 'lucide-react';
import { addDoc, collection, doc, onSnapshot, query, serverTimestamp, where } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, toIsoString } from '../../../database/firebase/firebase';
import { volunteerAcceptOrder, volunteerUpdateDeliveryStatus } from '../../../database/firebase/services/firebaseOperations';
import { useAuth } from '../context/AuthContext';
import type { DeliveryAssignment, VolunteerApplication, VolunteerRecord } from '../../../shared/types/database';
import { Button, EmptyState, Input, Skeleton, StatusBadge, SurfaceCard } from '../components/ui/Primitives';

function mapDeliveryDoc(id: string, data: Record<string, any>): DeliveryAssignment {
  return {
    id,
    taskType: data.taskType || 'delivery',
    orderId: data.orderId ?? null,
    orderNumber: data.orderNumber ?? null,
    printRequestId: data.printRequestId ?? null,
    requestNumber: data.requestNumber ?? null,
    rentalBookingId: data.rentalBookingId ?? null,
    buyerId: data.buyerId || '',
    volunteerId: data.volunteerId ?? null,
    volunteerName: data.volunteerName ?? null,
    volunteerPhone: data.volunteerPhone ?? null,
    volunteerDepartment: data.volunteerDepartment ?? null,
    assignedBy: data.assignedBy || '',
    pickupLocation: data.pickupLocation || 'RentMyCampus Desk (MSAJCE)',
    classroomDestination: data.classroomDestination || '',
    buyerNameMasked: data.buyerNameMasked || '',
    itemsSummary: data.itemsSummary ?? null,
    orderTotal: data.orderTotal != null ? Number(data.orderTotal) : null,
    status: data.status || 'Open',
    issueNotes: data.issueNotes ?? null,
    handedOverTo: data.handedOverTo ?? null,
    confirmationNote: data.confirmationNote ?? null,
    assignedAt: toIsoString(data.assignedAt),
    acceptedAt: data.acceptedAt ? toIsoString(data.acceptedAt) : null,
    pickedUpAt: data.pickedUpAt ? toIsoString(data.pickedUpAt) : null,
    outForDeliveryAt: data.outForDeliveryAt ? toIsoString(data.outForDeliveryAt) : null,
    deliveredAt: data.deliveredAt ? toIsoString(data.deliveredAt) : null,
    updatedAt: toIsoString(data.updatedAt),
  };
}

const CAPTAIN_STEPS = [
  { key: 'Accepted', label: 'Accepted' },
  { key: 'Picked Up', label: 'Order Picked' },
  { key: 'Out for Delivery', label: 'On the Way' },
  { key: 'Delivered', label: 'Delivered' },
] as const;

function resolveCaptainStepIndex(status: string): number {
  switch (status) {
    case 'Assigned':
    case 'Accepted':
      return 0;
    case 'Picked Up':
      return 1;
    case 'Out for Delivery':
      return 2;
    case 'Delivered':
      return 3;
    case 'Failed / Issue Reported':
      return 2;
    default:
      return 0;
  }
}

export function VolunteerPortal({ onRequireAuth }: { onRequireAuth: () => void }) {
  const { user, profile } = useAuth();

  const [application, setApplication] = useState<VolunteerApplication | null>(null);
  const [volunteerRec, setVolunteerRec] = useState<VolunteerRecord | null>(null);
  const [openOrders, setOpenOrders] = useState<DeliveryAssignment[]>([]);
  const [assignments, setAssignments] = useState<DeliveryAssignment[]>([]);
  const [loading, setLoading] = useState(true);

  const [department, setDepartment] = useState('CSE');
  const [yearOfStudy, setYearOfStudy] = useState('2nd Year');
  const [phone, setPhone] = useState('');
  const [motivation, setMotivation] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const [dispatchNotice, setDispatchNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [noteById, setNoteById] = useState<Record<string, string>>({});
  const [handoverById, setHandoverById] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!user) {
      setApplication(null);
      setVolunteerRec(null);
      setOpenOrders([]);
      setAssignments([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const unsubApp = onSnapshot(
      query(collection(db, 'volunteer_applications'), where('userId', '==', user.uid)),
      (snap) => {
        const list: VolunteerApplication[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            userId: data.userId,
            applicantName: data.applicantName || '',
            applicantEmail: data.applicantEmail || '',
            department: data.department,
            yearOfStudy: data.yearOfStudy,
            phone: data.phone,
            motivation: data.motivation,
            status: data.status,
            adminNotes: data.adminNotes ?? null,
            createdAt: toIsoString(data.createdAt),
            updatedAt: toIsoString(data.updatedAt),
          };
        });
        list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        setApplication(list[0] ?? null);
        setLoading(false);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'volunteer_applications')
    );

    const unsubVol = onSnapshot(
      doc(db, 'volunteers', user.uid),
      (snap) => {
        if (!snap.exists()) {
          setVolunteerRec(null);
          return;
        }
        const data = snap.data();
        setVolunteerRec({
          id: snap.id,
          userId: data.userId,
          fullName: data.fullName,
          department: data.department,
          yearOfStudy: data.yearOfStudy,
          phone: data.phone ?? null,
          isActive: Boolean(data.isActive),
          totalDeliveries: Number(data.totalDeliveries || 0),
          updatedAt: toIsoString(data.updatedAt),
        });
      },
      (err) => handleFirestoreError(err, OperationType.GET, `volunteers/${user.uid}`)
    );

    return () => {
      unsubApp();
      unsubVol();
    };
  }, [user]);

  const isActiveVolunteer = Boolean(
    profile?.role === 'volunteer' && profile?.status === 'active' && volunteerRec?.isActive
  );
  const isAdminUser = Boolean(
    profile && ['admin', 'super_admin'].includes(profile.role) && profile.status === 'active'
  );
  const canViewDispatch = isActiveVolunteer || isAdminUser;

  // Real-time Rapido-Captain Open Orders Pool + Claimed / Active Deliveries
  useEffect(() => {
    if (!user || !canViewDispatch) {
      setOpenOrders([]);
      setAssignments([]);
      return;
    }

    if (isAdminUser && !isActiveVolunteer) {
      const unsubAll = onSnapshot(
        collection(db, 'delivery_assignments'),
        (snap) => {
          const all = snap.docs.map((d) => mapDeliveryDoc(d.id, d.data()));
          const open = all.filter((da) => da.status === 'Open' && !da.volunteerId);
          const claimed = all.filter((da) => !(da.status === 'Open' && !da.volunteerId));
          open.sort((a, b) => b.assignedAt.localeCompare(a.assignedAt));
          claimed.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          setOpenOrders(open);
          setAssignments(claimed);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'delivery_assignments')
      );
      return () => unsubAll();
    }

    const unsubOpen = onSnapshot(
      query(collection(db, 'delivery_assignments'), where('status', '==', 'Open')),
      (snap) => {
        const list = snap.docs
          .map((d) => mapDeliveryDoc(d.id, d.data()))
          .filter((da) => !da.volunteerId);
        list.sort((a, b) => b.assignedAt.localeCompare(a.assignedAt));
        setOpenOrders(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'delivery_assignments')
    );

    const unsubMine = onSnapshot(
      query(collection(db, 'delivery_assignments'), where('volunteerId', '==', user.uid)),
      (snap) => {
        const list = snap.docs.map((d) => mapDeliveryDoc(d.id, d.data()));
        list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        setAssignments(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'delivery_assignments')
    );

    return () => {
      unsubOpen();
      unsubMine();
    };
  }, [user, canViewDispatch, isAdminUser, isActiveVolunteer]);

  const submitApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    try {
      await addDoc(collection(db, 'volunteer_applications'), {
        userId: user.uid,
        applicantName: profile.fullName,
        applicantEmail: profile.email,
        department: department.trim(),
        yearOfStudy: yearOfStudy.trim(),
        phone: phone.trim(),
        motivation: motivation.trim(),
        status: 'pending',
        adminNotes: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setFeedback('Application saved in Firestore. Only Admin-approved active Volunteers can access delivery tasks.');
      setMotivation('');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to submit application.');
    }
  };

  const handleAcceptOpenOrder = async (da: DeliveryAssignment) => {
    if (!user || !profile || busyId) return;
    setBusyId(da.id);
    setDispatchNotice(null);
    try {
      await volunteerAcceptOrder({
        assignmentId: da.id,
        volunteer: {
          uid: user.uid,
          fullName: volunteerRec?.fullName || profile.fullName,
          phone: volunteerRec?.phone || profile.phone || null,
          department: volunteerRec?.department || profile.department || null,
        },
      });
      setDispatchNotice({
        type: 'ok',
        text: `Accepted ${da.orderNumber || da.requestNumber || 'order'} for ${da.classroomDestination}. It is now locked exclusively to you.`,
      });
    } catch (err) {
      setDispatchNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not accept order. Another volunteer may have claimed it.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const updateDelivery = async (
    da: DeliveryAssignment,
    status: 'Accepted' | 'Picked Up' | 'Out for Delivery' | 'Delivered' | 'Failed / Issue Reported'
  ) => {
    if (!user || busyId) return;
    setBusyId(da.id);
    setDispatchNotice(null);
    try {
      await volunteerUpdateDeliveryStatus({
        assignmentId: da.id,
        volunteerId: user.uid,
        status,
        notes: noteById[da.id],
        handedOverTo: handoverById[da.id],
      });
      const label = da.orderNumber || da.requestNumber || 'Order';
      setDispatchNotice({
        type: 'ok',
        text:
          status === 'Picked Up'
            ? `${label} marked as Order Picked Up.`
            : status === 'Out for Delivery'
              ? `${label} is now On the Way to ${da.classroomDestination}.`
              : status === 'Delivered'
                ? `${label} confirmed Delivered!`
                : status === 'Accepted'
                  ? `${label} accepted.`
                  : `Issue reported for ${label}.`,
      });
    } catch (err) {
      setDispatchNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to update delivery status.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const activeTasks = useMemo(
    () => assignments.filter((a) => !['Delivered', 'Reassigned'].includes(a.status)),
    [assignments]
  );
  const completedTasks = useMemo(
    () => assignments.filter((a) => a.status === 'Delivered'),
    [assignments]
  );

  if (!user) {
    return (
      <EmptyState
        icon={<Truck className="w-6 h-6" />}
        title="Campus Volunteer Delivery Portal"
        description="Sign in to apply as an MSAJCE campus delivery volunteer or accept live classroom delivery requests."
        action={<Button onClick={onRequireAuth}>Sign In to Continue</Button>}
      />
    );
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
        </div>
      </div>
    );
  }

  if (!canViewDispatch) {
    return (
      <SurfaceCard className="max-w-xl mx-auto space-y-5">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-[#E5EBE0] border border-[#A7B9A2] text-[#536B57] flex items-center justify-center shrink-0">
            {application?.status === 'pending' ? (
              <Clock className="w-5 h-5" />
            ) : (
              <ShieldAlert className="w-5 h-5" />
            )}
          </div>
          <div>
            <h2 className="text-lg font-semibold text-[#536B57]">Volunteer Approval Required</h2>
            <p className="text-xs sm:text-sm text-[#737B70] mt-1 leading-relaxed">
              Pending applicants cannot access the Volunteer delivery dashboard. Admin approval is mandatory
              before receiving classroom delivery requests.
            </p>
          </div>
        </div>

        {application && (
          <div className="p-4 rounded-xl bg-[#F0EFE6] border border-[#E3E3D9] text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#293129]">Latest Application</span>
              <StatusBadge tone={application.status === 'rejected' ? 'danger' : 'forest'}>
                {application.status.toUpperCase()}
              </StatusBadge>
            </div>
            <p className="text-[#737B70]">
              Submitted: {new Date(application.createdAt).toLocaleString('en-IN')} · {application.department} (
              {application.yearOfStudy})
            </p>
            {application.adminNotes && <p className="text-[#293129]">Admin Note: {application.adminNotes}</p>}
          </div>
        )}

        {(!application || application.status === 'rejected') && (
          <form onSubmit={submitApplication} className="space-y-3.5 border-t border-[#E3E3D9] pt-4">
            <h3 className="text-sm font-semibold text-[#536B57]">Apply to Become a Campus Volunteer</h3>
            {feedback && (
              <p className="p-3 rounded-xl bg-[#E5EBE0] border border-[#A7B9A2] text-xs text-[#536B57]">
                {feedback}
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#293129] mb-1">Department</label>
                <Input
                  type="text"
                  required
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#293129] mb-1">Year of Study</label>
                <Input
                  type="text"
                  required
                  value={yearOfStudy}
                  onChange={(e) => setYearOfStudy(e.target.value)}
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#293129] mb-1">Phone Number</label>
              <Input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="9876543210"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#293129] mb-1">Availability &amp; Motivation</label>
              <textarea
                required
                rows={3}
                value={motivation}
                onChange={(e) => setMotivation(e.target.value)}
                placeholder="Free hours between lectures, campus blocks you cover..."
                className="w-full px-3.5 py-2.5 text-sm border border-[#E3E3D9] rounded-xl focus:outline-none focus:border-[#536B57]"
              />
            </div>
            <Button type="submit" fullWidth>
              Submit Volunteer Application
            </Button>
          </form>
        )}
      </SurfaceCard>
    );
  }

  const totalDeliveredDisplay = Math.max(completedTasks.length, Number(volunteerRec?.totalDeliveries || 0));

  return (
    <div className="space-y-6">
      {/* Captain Dispatch Header */}
      <SurfaceCard className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#536B57] flex items-center gap-1.5">
            <Truck className="w-3.5 h-3.5" />
            {isAdminUser && !isActiveVolunteer ? 'Admin Dispatch Supervisor Monitor' : 'Live Campus Captain Dispatch'}
          </p>
          <h2 className="text-lg sm:text-xl font-semibold text-[#536B57] mt-1">
            Campus Volunteer Delivery Captain
          </h2>
          <p className="text-xs sm:text-sm text-[#737B70] mt-0.5">
            {isAdminUser && !isActiveVolunteer
              ? 'Live view of all open non-delivered orders waiting in the volunteer pool, active captain deliveries, and completed handovers.'
              : 'Accept open campus orders in real time. Once you accept an order, it locks exclusively to you and disappears from every other volunteer\u2019s dashboard.'}
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2.5 shrink-0 tabular-nums">
          <div className="px-3.5 py-2.5 rounded-xl bg-[#FFFEFA] border border-[#A7B9A2] text-center">
            <p className="text-[11px] text-[#737B70]">Available</p>
            <p className="text-lg font-bold font-mono text-[#536B57]">{openOrders.length}</p>
          </div>
          <div className="px-3.5 py-2.5 rounded-xl bg-[#E5EBE0] border border-[#A7B9A2] text-center">
            <p className="text-[11px] text-[#536B57]">{isAdminUser && !isActiveVolunteer ? 'In Progress' : 'My Active'}</p>
            <p className="text-lg font-bold font-mono text-[#536B57]">{activeTasks.length}</p>
          </div>
          <div className="px-3.5 py-2.5 rounded-xl bg-[#F0EFE6] border border-[#E3E3D9] text-center">
            <p className="text-[11px] text-[#737B70]">Delivered</p>
            <p className="text-lg font-bold font-mono text-[#293129]">{totalDeliveredDisplay}</p>
          </div>
        </div>
      </SurfaceCard>

      {dispatchNotice && (
        <div
          className={`p-3.5 rounded-xl text-xs border flex items-center gap-2 ${
            dispatchNotice.type === 'ok'
              ? 'bg-[#E5EBE0] border-[#A7B9A2] text-[#536B57]'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {dispatchNotice.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{dispatchNotice.text}</span>
        </div>
      )}

      {/* 1. LIVE OPEN ORDERS POOL (First-Come-First-Served Atomic Claim) */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-[#536B57] flex items-center gap-2">
              <Sparkles className="w-4 h-4" />
              Available Campus Orders to Accept ({openOrders.length})
            </h3>
            <p className="text-xs text-[#737B70]">
              New classroom orders appear here immediately — tap Accept Order to claim the delivery.
            </p>
          </div>
        </div>

        {openOrders.length === 0 ? (
          <SurfaceCard className="py-8 text-center space-y-1.5 bg-[#FFFEFA]">
            <Package className="w-6 h-6 text-[#A7B9A2] mx-auto" />
            <p className="text-sm font-medium text-[#293129]">No Open Orders Waiting Right Now</p>
            <p className="text-xs text-[#737B70]">
              Whenever a student places a classroom delivery order, it will pop up here live for any active volunteer to accept.
            </p>
          </SurfaceCard>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {openOrders.map((da) => {
              const isBusy = busyId === da.id;
              return (
                <SurfaceCard
                  key={da.id}
                  className="space-y-3.5 text-xs border-[#A7B9A2] bg-[#FFFEFA] rmc-shadow-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-sm font-bold text-[#536B57]">
                        {da.orderNumber || da.requestNumber || da.id.slice(0, 8)}
                      </span>
                      <span className="block text-[11px] text-[#737B70]">
                        Placed {new Date(da.assignedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <StatusBadge tone="forest">Available to Accept</StatusBadge>
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#F0EFE6] border border-[#E3E3D9] space-y-1.5">
                    <p className="flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-[#536B57] shrink-0" />
                      <span className="text-[#737B70]">Pickup:</span>
                      <strong className="text-[#293129]">{da.pickupLocation}</strong>
                    </p>
                    <p className="flex items-center gap-1.5">
                      <Truck className="w-3.5 h-3.5 text-[#536B57] shrink-0" />
                      <span className="text-[#737B70]">Deliver To:</span>
                      <strong className="text-[#536B57]">{da.classroomDestination}</strong>
                    </p>
                    <p className="pl-5 text-[#737B70]">
                      Recipient: <strong className="text-[#293129]">{da.buyerNameMasked}</strong>
                    </p>
                    {da.itemsSummary && (
                      <p className="pl-5 text-[#293129] pt-0.5">
                        <span className="text-[#737B70]">Items: </span>
                        {da.itemsSummary}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-0.5">
                    <span className="text-[11px] font-medium text-[#536B57]">
                      Free ₹0 Campus Delivery
                      {da.orderTotal != null ? ` · Order ₹${Number(da.orderTotal).toFixed(0)}` : ''}
                    </span>
                    {isActiveVolunteer ? (
                      <Button
                        size="sm"
                        disabled={Boolean(busyId)}
                        onClick={() => handleAcceptOpenOrder(da)}
                      >
                        {isBusy ? 'Accepting...' : 'Accept Order to Deliver'}
                      </Button>
                    ) : (
                      <span className="text-[11px] font-medium text-[#737B70]">
                        Awaiting approved volunteer
                      </span>
                    )}
                  </div>
                </SurfaceCard>
              );
            })}
          </div>
        )}
      </div>

      {/* 2. MY ACTIVE CAPTAIN DELIVERIES */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-[#536B57]">
              {isAdminUser && !isActiveVolunteer
                ? `In-Progress Volunteer Deliveries (${activeTasks.length})`
                : `My Active Deliveries (${activeTasks.length})`}
            </h3>
            <p className="text-xs text-[#737B70]">
              {isAdminUser && !isActiveVolunteer
                ? 'Orders currently claimed by campus volunteers and being delivered.'
                : 'Update each delivery step in real time: Order Accepted → Order Picked → On the Way → Delivered.'}
            </p>
          </div>
        </div>

        {activeTasks.length === 0 ? (
          <EmptyState
            icon={<Truck className="w-6 h-6" />}
            title="No Active Delivery Right Now"
            description="Accept an available campus order above to start delivering."
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {activeTasks.map((da) => {
              const stepIdx = resolveCaptainStepIndex(da.status);
              const isBusy = busyId === da.id;
              const tone = da.status === 'Failed / Issue Reported' ? 'danger' : 'forest';

              return (
                <SurfaceCard key={da.id} className="space-y-4 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-sm font-bold text-[#536B57]">
                        {da.orderNumber || da.requestNumber || da.id.slice(0, 8)}
                      </span>
                      <span className="block text-[11px] text-[#737B70]">
                        {da.volunteerName
                          ? `Captain: ${da.volunteerName}${da.volunteerPhone ? ` · ${da.volunteerPhone}` : ''}`
                          : 'Claimed for exclusive delivery'}
                      </span>
                    </div>
                    <StatusBadge tone={tone}>
                      {da.status === 'Accepted'
                        ? 'Order Accepted'
                        : da.status === 'Picked Up'
                          ? 'Order Picked'
                          : da.status === 'Out for Delivery'
                            ? 'On the Way'
                            : da.status}
                    </StatusBadge>
                  </div>

                  {/* 4-Step Rapido Captain Stepper */}
                  <div className="grid grid-cols-4 gap-1.5">
                    {CAPTAIN_STEPS.map((st, idx) => {
                      const reached = idx <= stepIdx;
                      const current = idx === stepIdx && da.status !== 'Failed / Issue Reported';
                      return (
                        <div
                          key={st.key}
                          className={`p-2 rounded-lg border text-center transition-colors ${
                            current
                              ? 'bg-[#536B57] border-[#536B57] text-[#FFFEFA] font-semibold'
                              : reached
                                ? 'bg-[#E5EBE0] border-[#A7B9A2] text-[#536B57] font-medium'
                                : 'bg-[#F0EFE6] border-[#E3E3D9] text-[#96998E]'
                          }`}
                        >
                          <span className="block text-[10px] font-mono">{idx + 1}</span>
                          <span className="block text-[11px] truncate">{st.label}</span>
                        </div>
                      );
                    })}
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#F0EFE6] border border-[#E3E3D9] space-y-1.5">
                    <p className="flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-[#536B57] shrink-0" />
                      <span className="text-[#737B70]">Pickup:</span>
                      <strong className="text-[#293129]">{da.pickupLocation}</strong>
                    </p>
                    <p className="flex items-center gap-1.5">
                      <Truck className="w-3.5 h-3.5 text-[#536B57] shrink-0" />
                      <span className="text-[#737B70]">Destination:</span>
                      <strong className="text-[#536B57]">{da.classroomDestination}</strong>
                    </p>
                    <p className="pl-5 text-[#737B70]">
                      Recipient: <strong className="text-[#293129]">{da.buyerNameMasked}</strong>
                    </p>
                    {da.itemsSummary && (
                      <p className="pl-5 text-[#293129]">
                        <span className="text-[#737B70]">Items: </span>
                        {da.itemsSummary}
                      </p>
                    )}
                  </div>

                  {isActiveVolunteer && da.volunteerId === user.uid && (
                    <div className="space-y-2.5 pt-1">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <Input
                          type="text"
                          value={handoverById[da.id] || ''}
                          onChange={(e) => setHandoverById({ ...handoverById, [da.id]: e.target.value })}
                          placeholder="Handed over to (student name)"
                          className="text-xs"
                        />
                        <Input
                          type="text"
                          value={noteById[da.id] || ''}
                          onChange={(e) => setNoteById({ ...noteById, [da.id]: e.target.value })}
                          placeholder="Progress or issue note"
                          className="text-xs"
                        />
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {da.status === 'Assigned' && (
                          <Button
                            size="sm"
                            disabled={Boolean(busyId)}
                            onClick={() => updateDelivery(da, 'Accepted')}
                          >
                            {isBusy ? 'Updating...' : 'Accept Assignment'}
                          </Button>
                        )}

                        {['Assigned', 'Accepted', 'Failed / Issue Reported'].includes(da.status) && (
                          <Button
                            size="sm"
                            disabled={Boolean(busyId)}
                            onClick={() => updateDelivery(da, 'Picked Up')}
                          >
                            {isBusy ? 'Updating...' : 'Order Picked'}
                          </Button>
                        )}

                        {['Accepted', 'Picked Up', 'Failed / Issue Reported'].includes(da.status) && (
                          <Button
                            size="sm"
                            variant={da.status === 'Picked Up' ? 'primary' : 'secondary'}
                            disabled={Boolean(busyId)}
                            onClick={() => updateDelivery(da, 'Out for Delivery')}
                          >
                            {isBusy ? 'Updating...' : 'On the Way'}
                          </Button>
                        )}

                        {['Accepted', 'Picked Up', 'Out for Delivery', 'Failed / Issue Reported'].includes(da.status) && (
                          <Button
                            size="sm"
                            variant={da.status === 'Out for Delivery' ? 'primary' : 'secondary'}
                            disabled={Boolean(busyId)}
                            onClick={() => updateDelivery(da, 'Delivered')}
                          >
                            {isBusy ? 'Updating...' : 'Delivered'}
                          </Button>
                        )}

                        <Button
                          size="sm"
                          variant="danger"
                          disabled={Boolean(busyId)}
                          onClick={() => updateDelivery(da, 'Failed / Issue Reported')}
                        >
                          Report Issue
                        </Button>
                      </div>
                    </div>
                  )}
                </SurfaceCard>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. COMPLETED DELIVERIES */}
      {completedTasks.length > 0 && (
        <SurfaceCard className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-[#536B57]">
              Completed Deliveries ({completedTasks.length})
            </h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {completedTasks.slice(0, 10).map((da) => (
              <div
                key={da.id}
                className="p-3.5 rounded-xl bg-[#F0EFE6]/70 border border-[#E3E3D9] flex items-start justify-between gap-3"
              >
                <div className="space-y-0.5 min-w-0">
                  <p className="font-mono font-semibold text-[#536B57]">
                    {da.orderNumber || da.requestNumber || da.id.slice(0, 8)}
                  </p>
                  <p className="text-[#293129] truncate">
                    {da.classroomDestination} · {da.buyerNameMasked}
                  </p>
                  {da.handedOverTo && (
                    <p className="text-[11px] text-[#737B70]">Handed over to: {da.handedOverTo}</p>
                  )}
                </div>
                <StatusBadge tone="success">Delivered</StatusBadge>
              </div>
            ))}
          </div>
        </SurfaceCard>
      )}
    </div>
  );
}
