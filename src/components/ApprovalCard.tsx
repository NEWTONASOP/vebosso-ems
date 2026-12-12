// ============================================================================
// VEBOSSO EMS — Approval Card Component (Premium Fintech Aesthetic)
// ============================================================================

import { format } from 'date-fns';
import { useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { imageSource } from '../lib/imageSource';
import { Button, Dialog, Modal, Portal, Text } from 'react-native-paper';
import Animated, { FadeInDown, LinearTransition } from 'react-native-reanimated';
import { AnimatedPressable } from './AnimatedPressable';
import { ImageViewerModal } from './ImageViewerModal';

import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { AppTheme, appSoftShadow } from '../constants/theme';
import { WORK_LOG_STATUS_CONFIG } from '../constants/roles';
import { findCheckInPhotoMeta, formatPhotoStamp } from '../lib/checkInPhotoMeta';
import { formatWorkLogDateLabel } from '../lib/workLogDates';
import { WorkLogWithProfile } from '../types/database';
import { supabase } from '../lib/supabase';

/** Only the first few cards animate in — a long list would otherwise crawl. */
const ANIMATED_ITEMS = 8;

interface ApprovalCardProps {
  workLog: WorkLogWithProfile;
  onApprove: (workLogId: string) => void;
  onReject: (workLogId: string) => void;
  onAssignAndApprove?: (workLog: WorkLogWithProfile) => void;
  index?: number;
  isApproving?: boolean;
  isRejecting?: boolean;
}

export function ApprovalCard({ workLog, onApprove, onReject, onAssignAndApprove, index = 0, isApproving = false, isRejecting = false }: ApprovalCardProps) {
  const [showTaskDialog, setShowTaskDialog] = useState(false);
  const [checkInPhotoUrls, setCheckInPhotoUrls] = useState<string[]>([]);
  const [checkOutPhotoUrls, setCheckOutPhotoUrls] = useState<string[]>([]);
  const [selectedPhoto, setSelectedPhoto] = useState<{
    url: string;
    caption?: string | null;
    warning?: string | null;
  } | null>(null);

  // Reset state during render when workLog changes
  const [prevWorkLogId, setPrevWorkLogId] = useState<string | undefined>(undefined);
  if (workLog?.id !== prevWorkLogId) {
    setPrevWorkLogId(workLog?.id);
    setCheckInPhotoUrls([]);
    setCheckOutPhotoUrls([]);
  }

  useEffect(() => {
    const paths = workLog?.check_in_photos;
    if (!paths?.length) {
      setCheckInPhotoUrls([]);
      return;
    }
    let isMounted = true;
    const loadPhotos = async () => {
      try {
        const urls = await Promise.all(
          paths.map(async (path) => {
            const { data } = await supabase.storage.from('checkouts').createSignedUrl(path, 3600);
            return data?.signedUrl || '';
          })
        );
        if (isMounted) setCheckInPhotoUrls(urls.filter(Boolean));
      } catch (err) {
        console.error('Failed to load check-in photo URLs:', err);
      }
    };
    void loadPhotos();
    return () => {
      isMounted = false;
    };
  }, [workLog?.check_in_photos]);

  useEffect(() => {
    const paths = workLog?.check_out_photos;
    if (!paths?.length) {
      setCheckOutPhotoUrls([]);
      return;
    }
    let isMounted = true;
    const loadPhotos = async () => {
      try {
        const urls = await Promise.all(
          paths.map(async (path) => {
            const { data } = await supabase.storage.from('checkouts').createSignedUrl(path, 3600);
            return data?.signedUrl || '';
          })
        );
        if (isMounted) setCheckOutPhotoUrls(urls.filter(Boolean));
      } catch (err) {
        console.error('Failed to load checkout photo URLs:', err);
      }
    };
    void loadPhotos();
    return () => {
      isMounted = false;
    };
  }, [workLog?.check_out_photos]);
  
  const profile = workLog.profiles;
  const statusConfig = WORK_LOG_STATUS_CONFIG[workLog.status];
  
  const checkInTime = workLog.check_in_time
    ? format(new Date(workLog.check_in_time), 'hh:mm a')
    : '--';

  const checkOutTime = workLog.check_out_time
    ? format(new Date(workLog.check_out_time), 'hh:mm a')
    : null;

  const dateLabel = formatWorkLogDateLabel(workLog.date);

  const checkInWasNeverApproved =
    workLog.status === 'pending_checkout' && !workLog.check_in_approved;

  const hasEndOfDayDetails =
    workLog.status === 'pending_checkout' &&
    Boolean(workLog.check_out_time || workLog.day_report);

  const getAvatarColors = () => {
    // @ts-ignore - role might be missing if not explicitly fetched in the join, defaulting safely
    const role = profile.role || 'member';
    switch (role) {
      case 'owner': return { bg: AppTheme.violetSoft, text: AppTheme.violet };
      case 'manager': return { bg: AppTheme.blueSoft, text: AppTheme.blue };
      case 'member': default: return { bg: AppTheme.soft, text: AppTheme.inkSoft };
    }
  };

  const avatarColors = getAvatarColors();

  const handleApproveClick = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    
    // For check-in approvals, show option to assign task
    if (workLog.status === 'pending_approval' && onAssignAndApprove) {
      setShowTaskDialog(true);
    } else {
      // For checkout approvals, directly approve
      onApprove(workLog.id);
    }
  };

  const handleApproveOnly = () => {
    setShowTaskDialog(false);
    onApprove(workLog.id);
  };

  const handleApproveWithTask = () => {
    setShowTaskDialog(false);
    onAssignAndApprove?.(workLog);
  };

  return (
    <Animated.View 
      entering={index < ANIMATED_ITEMS ? FadeInDown.delay(index * 50).springify() : undefined}
      layout={index < ANIMATED_ITEMS ? LinearTransition.springify() : undefined}
      style={styles.card}
    >
      {/* Header Info */}
      <View style={styles.header}>
        <View style={[styles.avatar, { backgroundColor: avatarColors.bg }]}>
          <Text style={[styles.avatarLabel, { color: avatarColors.text }]}>
            {profile.full_name.substring(0, 2).toUpperCase()}
          </Text>
        </View>
        <View style={styles.headerInfo}>
          <Text style={styles.name}>{profile.full_name}</Text>
          <Text style={styles.employeeId}>{profile.employee_id}</Text>
        </View>
        <View style={[styles.statusBadge, { backgroundColor: statusConfig.backgroundColor }]}>
          <Text style={[styles.statusBadgeText, { color: statusConfig.color }]}>
            {statusConfig.label}
          </Text>
        </View>
      </View>

      {dateLabel && (
        <View style={styles.dateBanner}>
          <Feather name="calendar" size={14} color={AppTheme.amber} />
          <Text style={styles.dateBannerText}>{dateLabel}</Text>
        </View>
      )}

      {checkInWasNeverApproved && (
        <View style={styles.unapprovedBanner}>
          <Feather name="alert-circle" size={14} color={AppTheme.amber} />
          <Text style={styles.unapprovedBannerText}>
            Check-in was not approved before the member ended their day.
          </Text>
        </View>
      )}

      {/* Time & Designation Fields */}
      <View style={styles.timeRow}>
        <View style={styles.timeItem}>
          <Text style={styles.timeLabel}>Check-in Time</Text>
          <Text style={styles.timeValue}>{checkInTime}</Text>
        </View>
        {checkOutTime ? (
          <View style={styles.timeItem}>
            <Text style={styles.timeLabel}>Check-out Time</Text>
            <Text style={styles.timeValue}>{checkOutTime}</Text>
          </View>
        ) : profile.department ? (
          <View style={styles.timeItem}>
            <Text style={styles.timeLabel}>Designation</Text>
            <Text style={styles.timeValue}>{profile.department}</Text>
          </View>
        ) : null}
      </View>
      {profile.department && checkOutTime ? (
        <Text style={styles.departmentCaption}>{profile.department}</Text>
      ) : null}

      {/* Check-in Plan details */}
      {workLog.check_in_plan && (
        <View style={styles.planSection}>
          <View style={styles.planLabelRow}>
            <Feather name="clipboard" size={14} color={AppTheme.blue} />
            <Text style={styles.planLabel}> Plan for Today</Text>
          </View>
          <Text style={styles.planText}>{workLog.check_in_plan}</Text>
          {checkInPhotoUrls.length > 0 && (
            <View style={styles.photosSection}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.photosScroll}>
                <View style={styles.photosContainer}>
                  {checkInPhotoUrls.map((url, index) => {
                    const path = workLog.check_in_photos?.[index];
                    const stamp = formatPhotoStamp(findCheckInPhotoMeta(workLog.check_in_photo_meta, path, index));
                    return (
                      <Pressable
                        key={`in-${index}`}
                        onPress={() => setSelectedPhoto({ url, caption: stamp?.overlay, warning: stamp?.warning })}
                        style={({ pressed }) => [styles.photoWrapper, pressed && { opacity: 0.9 }]}
                      >
                        <Image source={imageSource(url)} style={styles.photo} contentFit="cover" />
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>
              {checkInPhotoUrls.map((_, index) => {
                const path = workLog.check_in_photos?.[index];
                const stamp = formatPhotoStamp(findCheckInPhotoMeta(workLog.check_in_photo_meta, path, index));
                if (!stamp) return null;
                return (
                  <View key={`in-stamp-${index}`} style={styles.photoStampRow}>
                    <Text style={styles.photoStampText} numberOfLines={2}>{stamp.inline}</Text>
                    {stamp.warning ? <Text style={styles.photoStampWarn}>{stamp.warning}</Text> : null}
                  </View>
                );
              })}
            </View>
          )}
        </View>
      )}

      {/* End of day — day report & checkout photos (same card) */}
      {hasEndOfDayDetails && (
        <View style={styles.planSection}>
          <View style={styles.planLabelRow}>
            <Feather name="file-text" size={14} color={AppTheme.blue} />
            <Text style={styles.planLabel}> Day Report</Text>
          </View>
          {workLog.day_report ? (
            <Text style={styles.planText}>{workLog.day_report}</Text>
          ) : (
            <Text style={styles.planPlaceholder}>No day report provided.</Text>
          )}

          {checkOutPhotoUrls.length > 0 && (
            <View style={styles.photosSection}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.photosScroll}>
                <View style={styles.photosContainer}>
                  {checkOutPhotoUrls.map((url, index) => (
                    <Pressable
                      key={`out-${index}`}
                      onPress={() => setSelectedPhoto({ url })}
                      style={({ pressed }) => [styles.photoWrapper, pressed && { opacity: 0.9 }]}
                    >
                      <Image source={imageSource(url)} style={styles.photo} contentFit="cover" />
                    </Pressable>
                  ))}
                </View>
              </ScrollView>
            </View>
          )}
        </View>
      )}

      {/* Actions (Approve/Reject) */}
      {(workLog.status === 'pending_approval' || workLog.status === 'pending_checkout') && (
        <View style={styles.actions}>
          <AnimatedPressable
            style={({ pressed }) => [
              styles.rejectBtn,
              pressed && styles.btnPressed
            ]}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
              onReject(workLog.id);
            }}
            disabled={isApproving || isRejecting}
          >
            <Feather name="corner-up-left" size={14} color={AppTheme.inkSoft} />
            <Text style={styles.rejectBtnText}>
              {isRejecting ? 'Sending...' : 'Send back'}
            </Text>
          </AnimatedPressable>

          <AnimatedPressable
            style={({ pressed }) => [
              styles.approveBtn,
              pressed && styles.btnPressed
            ]}
            onPress={handleApproveClick}
            disabled={isApproving || isRejecting}
          >
            <Feather name="check" size={14} color={AppTheme.white} />
            <Text style={styles.approveBtnText}>
              {isApproving ? 'Approving...' : 'Approve'}
            </Text>
          </AnimatedPressable>
        </View>
      )}

      {/* Task Assignment Dialog */}
      <Portal>
        <Dialog 
          visible={showTaskDialog} 
          onDismiss={() => setShowTaskDialog(false)}
          style={styles.dialog}
        >
          <Dialog.Title style={styles.dialogTitle}>Assign a Task?</Dialog.Title>
          <Dialog.Content>
            <Text style={styles.dialogText}>
              Would you like to assign a task to {profile.full_name} along with the approval?
            </Text>
          </Dialog.Content>
          <View style={styles.dialogActions}>
            <Button 
              mode="contained"
              onPress={handleApproveWithTask}
              style={styles.dialogButtonSecondary}
              contentStyle={styles.dialogButtonContent}
              buttonColor={AppTheme.soft}
              textColor={AppTheme.ink}
              labelStyle={styles.dialogButtonSecondaryText}
            >
              Assign Task
            </Button>
            <Button 
              mode="contained"
              onPress={handleApproveOnly}
              style={styles.dialogButtonPrimary}
              contentStyle={styles.dialogButtonContent}
              buttonColor={AppTheme.charcoal}
              textColor={AppTheme.white}
              labelStyle={styles.dialogButtonPrimaryText}
            >
              Just Approve
            </Button>
          </View>
        </Dialog>
      </Portal>

      <ImageViewerModal
        uri={selectedPhoto?.url ?? null}
        caption={selectedPhoto?.caption}
        warning={selectedPhoto?.warning}
        onDismiss={() => setSelectedPhoto(null)}
      />
    </Animated.View>
  );
}

// ============================================================================
// Styles
// ============================================================================

const styles = StyleSheet.create({
  card: {
    backgroundColor: AppTheme.card,
    borderRadius: 22,
    padding: 20,
    marginBottom: 14,
    ...appSoftShadow,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLabel: {
    fontFamily: 'Inter_800ExtraBold',
    fontSize: 16,
  },
  headerInfo: {
    flex: 1,
    marginLeft: 12,
  },
  name: {
    fontFamily: 'Inter_700Bold',
    fontSize: 16,
    color: AppTheme.ink,
    letterSpacing: -0.2,
  },
  employeeId: {
    fontFamily: 'Inter_500Medium',
    fontSize: 12,
    color: AppTheme.mute,
    marginTop: 2,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },
  statusBadgeText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 10,
  },
  dateBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 12,
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignSelf: 'flex-start',
    backgroundColor: AppTheme.amberSoft,
    borderRadius: 10,
  },
  dateBannerText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
    color: AppTheme.amber,
  },
  unapprovedBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: AppTheme.amberSoft,
    borderRadius: 12,
  },
  unapprovedBannerText: {
    flex: 1,
    fontFamily: 'Inter_500Medium',
    fontSize: 12,
    lineHeight: 18,
    color: AppTheme.amber,
  },
  departmentCaption: {
    fontFamily: 'Inter_500Medium',
    fontSize: 12,
    color: AppTheme.mute,
    marginTop: 8,
  },
  timeRow: {
    flexDirection: 'row',
    marginTop: 16,
    gap: 12,
  },
  timeItem: {
    flex: 1,
    backgroundColor: AppTheme.soft,
    padding: 12,
    borderRadius: 14,
  },
  timeLabel: {
    fontFamily: 'Inter_500Medium',
    fontSize: 11,
    color: AppTheme.mute,
    marginBottom: 4,
  },
  timeValue: {
    fontFamily: 'Inter_700Bold',
    fontSize: 14,
    color: AppTheme.ink,
  },
  planSection: {
    marginTop: 14,
    backgroundColor: AppTheme.blueSoft,
    borderRadius: 14,
    padding: 14,
  },
  planLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  planLabel: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
    color: AppTheme.blue,
  },
  planText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: AppTheme.inkSoft,
    lineHeight: 18,
  },
  planPlaceholder: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: AppTheme.mute,
    fontStyle: 'italic',
    lineHeight: 18,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  rejectBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AppTheme.soft,
    borderRadius: 20,
    height: 40,
    gap: 6,
  },
  rejectBtnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
    color: AppTheme.ink,
  },
  approveBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AppTheme.charcoal,
    borderRadius: 20,
    height: 40,
    gap: 6,
  },
  approveBtnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
    color: AppTheme.white,
  },
  btnPressed: {
    transform: [{ scale: 0.97 }],
    opacity: 0.9,
  },
  dialog: {
    borderRadius: 22,
    backgroundColor: AppTheme.card,
    ...appSoftShadow,
  },
  dialogTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 20,
    color: AppTheme.ink,
    paddingHorizontal: 24,
    paddingTop: 24,
  },
  dialogText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 15,
    color: AppTheme.mute,
    lineHeight: 22,
    paddingHorizontal: 24,
  },
  dialogActions: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    paddingBottom: 20,
    paddingTop: 16,
    gap: 10,
  },
  dialogButtonContent: {
    height: 44,
  },
  dialogButtonSecondary: {
    flex: 1,
    borderRadius: 14,
  },
  dialogButtonSecondaryText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 15,
  },
  dialogButtonPrimary: {
    flex: 1,
    borderRadius: 14,
  },
  dialogButtonPrimaryText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 15,
  },
  photosSection: {
    marginTop: 8,
  },
  photosScroll: {
    marginVertical: 4,
  },
  photosContainer: {
    flexDirection: 'row',
    gap: 8,
  },
  photoWrapper: {
    width: 60,
    height: 60,
    borderRadius: 10,
    overflow: 'hidden',
  },
  photo: {
    width: '100%',
    height: '100%',
  },
  photoStampRow: {
    marginTop: 4,
    gap: 2,
  },
  photoStampText: {
    fontFamily: 'Inter_500Medium',
    fontSize: 11.5,
    color: AppTheme.inkSoft,
    lineHeight: 16,
  },
  photoStampWarn: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11.5,
    color: AppTheme.coral,
  },
  fullImageModal: {
    margin: 0,
    padding: 0,
    justifyContent: 'center',
    alignItems: 'center',
    width: '100%',
    height: '100%',
  },
  fullImageWrapper: {
    width: '100%',
    height: '100%',
    backgroundColor: 'rgba(0, 0, 0, 0.9)',
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  fullImage: {
    width: '90%',
    height: '80%',
  },
  closeFullImageBtn: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 60 : 40,
    right: 20,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    borderRadius: 20,
    width: 40,
    height: 40,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
