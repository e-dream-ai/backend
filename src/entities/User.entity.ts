import {
  BeforeInsert,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Generated,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";
import { Dream } from "./Dream.entity";
import { Playlist } from "./Playlist.entity";
import { Role } from "./Role.entity";
import { Vote } from "./Vote.entity";
import { Invite } from "./Invite.entity";
import {
  NEW_USER_DEFAULT_QUOTA,
  DEFAULT_DAILY_PROVIDER_QUOTA_USD,
} from "constants/user.constants";
import { ApiKey } from "./ApiKey.entity";
import { Keyframe } from "./Keyframe.entity";
import { Report } from "./Report.entity";

@Entity()
@Index("IDX_USER_EMAIL_LOWER", { synchronize: false })
@Index("UQ_USER_EMAIL_LOWER", { synchronize: false })
export class User {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: "string" })
  @Generated("uuid")
  @Index()
  uuid: string;

  @Index()
  @Column({ nullable: true, type: "varchar", length: 64 })
  workOSId: string | null;

  @Column({ nullable: true, type: "varchar" })
  cognitoId: string | null;

  @Column({ type: "varchar" })
  email: string;

  @Column({ nullable: true, type: "varchar", length: 50 })
  name?: string | null;

  @Column({ nullable: true, type: "varchar" })
  lastName?: string | null;

  @Column({ nullable: true, type: "varchar" })
  description?: string | null;

  @Column({ nullable: true, type: "varchar" })
  avatar?: string | null;

  @OneToMany(() => Dream, (dream) => dream.user)
  dreams: Dream[];

  @OneToMany(() => ApiKey, (apikey) => apikey.user)
  apikeys: ApiKey[];

  @OneToMany(() => Vote, (vote) => vote.user, {
    cascade: ["soft-remove"],
  })
  votes: Vote[];

  @OneToMany(() => Playlist, (playlist) => playlist.user)
  playlists: Playlist[];

  @OneToMany(() => Keyframe, (keyframe) => keyframe.user)
  keyframes: Playlist[];

  @OneToMany(() => Report, (report) => report.reportedBy)
  reports: Report[];

  @OneToMany(() => Report, (report) => report.reportedBy)
  processedReports: Report[];

  /**
   *  Role
   */
  @ManyToOne(() => Role)
  @JoinColumn()
  role: Role;

  /**
   * current dream
   */
  @ManyToOne(() => Dream, { nullable: true })
  @JoinColumn()
  currentDream?: Dream | null;

  /**
   * current playlist
   */
  @ManyToOne(() => Playlist, { nullable: true })
  @JoinColumn()
  currentPlaylist?: Playlist | null;

  /**
   * nsfw flag
   */
  @Column({
    type: "boolean",
    default: false,
  })
  nsfw: boolean;

  /**
   * enable marketing emails flag
   */
  @Column({
    type: "boolean",
    default: true,
  })
  enableMarketingEmails: boolean;

  @Column({
    type: "boolean",
    default: false,
  })
  enableCreatingProprietaryDreams: boolean;

  /**
   * signup invite
   */
  @ManyToOne(() => Invite, { nullable: true })
  @JoinColumn()
  signupInvite?: Invite | null;

  /**
   * Processed video size on bytes
   */
  @Column({ type: "bigint", default: 0 })
  quota?: number;

  /**
   * current spendable provider credits (USD) against the company provider key,
   * refilled nightly to `dailyQuotaUsd`
   */
  @Column({ type: "numeric", precision: 10, scale: 4, default: 0 })
  providerCreditsUsd: string;

  /**
   * per-user daily provider-credit quota; `null` means unlimited
   * (the user always uses the company provider key)
   */
  @Column({
    type: "numeric",
    precision: 10,
    scale: 4,
    nullable: true,
    default: DEFAULT_DAILY_PROVIDER_QUOTA_USD,
  })
  dailyQuotaUsd: string | null;

  /**
   * verified
   */
  @Column({
    type: "boolean",
    default: false,
  })
  verified: boolean;

  /**
   * last_login_at saves the last login user date
   * users with null last_login_at are considered unverified (have never logged in)
   */
  @Column({ nullable: true, type: "timestamp" })
  last_login_at: Date;

  /**
   * last_client_ping_at saves the client ping sent
   * users with null last_client_ping_at are those doesn't have used client
   */
  @Column({ nullable: true, type: "timestamp" })
  last_client_ping_at: Date | null;

  /**
   * last_client_version saves the last version seen from client headers
   */
  @Column({ nullable: true, type: "varchar", length: 64 })
  last_client_version: string | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  @DeleteDateColumn()
  deleted_at: Date | null;

  @BeforeInsert()
  setQuota() {
    this.quota = NEW_USER_DEFAULT_QUOTA;
  }
}
