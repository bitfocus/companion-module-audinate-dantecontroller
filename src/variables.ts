import { createModuleLogger, type CompanionVariableDefinitions } from '@companion-module/base'
import {
	channelFieldDevices,
	deviceProperty,
	getAudioRxChannelSource,
	getChannelSubscriptionName,
	getVideoRxChannelSource,
	isAudioChannelRead,
	SUBSCRIPTION_STATE_NOT_SUBSCRIBED,
	SUBSCRIPTION_STATE_OFFLINE,
	subscriptionStateValue,
	channelDisplayLabel,
	videoSubscriptionStatusLabel,
	type DeviceData,
} from './api/index.js'
import { variablesEnabled } from './config.js'
import type { DanteVariableValues } from './types.js'
import type DanteInstance from './main.js'
import { sanitiseVariableId } from './utils/sanitise.js'
import { VariablePublisher } from './variable-publisher.js'
import { brandedEntries, channelNumbers, type DeviceIp, type DeviceName } from './api/ids.js'

const logger = createModuleLogger('variables')

const publishers = new WeakMap<DanteInstance, VariablePublisher>()

/**
 * The instance's publisher. Every variable push goes through it, so a value that has not changed
 * is never sent twice. Created on first use so test doubles of the instance need no setup.
 */
export function variablePublisher(self: DanteInstance): VariablePublisher {
	let publisher = publishers.get(self)
	if (!publisher) {
		publisher = new VariablePublisher(self)
		publishers.set(self, publisher)
	}
	return publisher
}

/**
 * Builds the set of variable definitions for all known devices and publishes it, if it changed.
 *
 * The schema makes `devices` a required key, which is why a set without it needs the cast. An
 * empty set is still published, so choosing no variables removes the ones a previous run created.
 */
export function UpdateVariableDefinitions(self: DanteInstance): void {
	const variables = {} as CompanionVariableDefinitions<DanteVariableValues>

	if (variablesEnabled(self.config, 'device')) {
		variables.devices = { name: 'Dante Devices' }
		addDevicePropertyDefinitions(self, variables)
	}
	if (variablesEnabled(self.config, 'routing')) {
		addRoutingDefinitions(self, variables)
	}

	variablePublisher(self).setDefinitions(variables)
}

/**
 * The prefix of every variable id for a device: its name made safe for Companion. Undefined for a
 * device that has no name yet.
 */
export function variableDeviceKey(device: { name?: DeviceName }): string | undefined {
	return device.name ? sanitiseVariableId(device.name) : undefined
}

/**
 * Definitions for the routing variables, built from the same device set the per-device action
 * fields are (live devices plus ones whose channels are remembered), so a device that blips keeps
 * its variables and their last values.
 *
 * Definition names carry the device name but never a channel name: a channel rename then changes
 * one value, instead of re-sending every definition on the network.
 */
function addRoutingDefinitions(
	self: DanteInstance,
	variables: CompanionVariableDefinitions<DanteVariableValues>,
): void {
	for (const { name } of channelFieldDevices(self)) {
		const id = variableDeviceKey({ name })
		if (id === undefined) continue
		variables[`${id}_device_name`] = { name: `Dante device name of ${name}` }

		for (const choice of self.rxChannelsChoices[name] ?? []) {
			variables[`${id}_rx_${choice.id}_name`] = { name: `${name} audio receive channel ${choice.id} name` }
			variables[`${id}_rx_${choice.id}_label`] = { name: `${name} audio receive channel ${choice.id} label` }
			variables[`${id}_rx_${choice.id}_source`] = { name: `${name} audio receive channel ${choice.id} source` }
			variables[`${id}_rx_${choice.id}_status`] = {
				name: `${name} audio receive channel ${choice.id} subscription status`,
			}
		}
		for (const choice of self.txChannelsChoices[name] ?? []) {
			variables[`${id}_tx_${choice.id}_name`] = { name: `${name} audio transmit channel ${choice.id} name` }
			variables[`${id}_tx_${choice.id}_label`] = { name: `${name} audio transmit channel ${choice.id} label` }
		}
		for (const choice of self.videoRxChannelsChoices?.[name] ?? []) {
			variables[`${id}_rx_video_${choice.id}_name`] = { name: `${name} video receive channel ${choice.id} name` }
			variables[`${id}_rx_video_${choice.id}_label`] = {
				name: `${name} video receive channel ${choice.id} label`,
			}
			variables[`${id}_rx_video_${choice.id}_source`] = {
				name: `${name} video receive channel ${choice.id} source`,
			}
			variables[`${id}_rx_video_${choice.id}_status`] = {
				name: `${name} video receive channel ${choice.id} subscription status`,
			}
		}
		for (const choice of self.videoTxChannelsChoices?.[name] ?? []) {
			variables[`${id}_tx_video_${choice.id}_name`] = { name: `${name} video transmit channel ${choice.id} name` }
			variables[`${id}_tx_video_${choice.id}_label`] = {
				name: `${name} video transmit channel ${choice.id} label`,
			}
		}
	}
}

/** Definitions for the per-device property variables. */
function addDevicePropertyDefinitions(
	self: DanteInstance,
	variables: CompanionVariableDefinitions<DanteVariableValues>,
): void {
	for (const [, device] of brandedEntries(self.devicesData)) {
		const id = variableDeviceKey(device)
		if (!device.name || id === undefined) continue
		variables[`${id}_ip`] = { name: 'Ip address of ' + device.name }
		variables[`${id}_locked`] = { name: 'Device lock state of ' + device.name }
		variables[`${id}_tx`] = { name: 'Number of audio outputs for ' + device.name }
		variables[`${id}_tx_names`] = { name: 'Audio output names for ' + device.name }
		variables[`${id}_rx`] = { name: 'Number of audio inputs for ' + device.name }
		variables[`${id}_rx_names`] = { name: 'Audio input names for ' + device.name }
		variables[`${id}_tx_video`] = { name: 'Number of video outputs for ' + device.name }
		variables[`${id}_tx_names_video`] = { name: 'Video output names for ' + device.name }
		variables[`${id}_rx_video`] = { name: 'Number of video inputs for ' + device.name }
		variables[`${id}_rx_names_video`] = { name: 'Video input names for ' + device.name }
		variables[`${id}_sr`] = { name: 'Sample rate of ' + device.name }
		variables[`${id}_pullup`] = { name: 'Sample rate pullup of ' + device.name }
		variables[`${id}_latency`] = { name: 'Latency of ' + device.name + ' (in ms)' }
		variables[`${id}_encoding`] = { name: 'Encoding of ' + device.name }
		variables[`${id}_output_levels`] = { name: 'Output levels of ' + device.name }
		variables[`${id}_model_name`] = { name: 'Model name of ' + device.name }
		variables[`${id}_product_version`] = { name: 'Product version of ' + device.name }
		variables[`${id}_dante_model`] = { name: 'Dante model of ' + device.name }
		variables[`${id}_dante_software_version`] = { name: 'Dante software version of ' + device.name }
		variables[`${id}_hardware_version`] = { name: 'Hardware version of ' + device.name }
		variables[`${id}_manufacturer`] = { name: 'Manufacturer of ' + device.name }
		variables[`${id}_manufacturer_short`] = { name: 'Manufacturer (short) of ' + device.name }
		variables[`${id}_software_version`] = { name: 'Software version of ' + device.name }
		variables[`${id}_software_build`] = { name: 'Software build of ' + device.name }
		variables[`${id}_dante_software_build`] = { name: 'Dante software build of ' + device.name }
		variables[`${id}_hardware_build`] = { name: 'Hardware build of ' + device.name }
	}
}

/**
 * Every variable category `CheckVariables` knows how to refresh, used when no explicit set is given.
 *
 * `pullup` was missing here despite having both a definition and a case below, so a full sweep
 * never refreshed `<device>_pullup` - it only ever updated when a settings reply happened to pass
 * 'pullup' explicitly.
 */
export const ALL_VARIABLE_TYPES = [
	'ip',
	'locked',
	'rx',
	'tx',
	'rx_names',
	'tx_names',
	'rx_video',
	'tx_video',
	'rx_names_video',
	'tx_names_video',
	'sr',
	'latency',
	'encoding',
	'pullup',
	'output_levels',
	'manf',
	'versions',
] as const

/**
 * The categories whose replies can change a routing variable. A request for any of them refreshes
 * the device's routing values; the publisher then sends only the ones that differ.
 */
const ROUTING_TYPES = new Set<string>([
	'rx',
	'tx',
	'rx_names',
	'tx_names',
	'rx_video',
	'tx_video',
	'rx_names_video',
	'tx_names_video',
])

/**
 * Recomputes and pushes current variable values to Companion.
 * @param ipAddress If given, restricts the update to the device at this IP; otherwise all known devices are updated.
 * @param variableTypes Which variable categories to refresh; defaults to all categories if none are given.
 */
export function CheckVariables(self: DanteInstance, ipAddress?: DeviceIp, ...variableTypes: string[]): void {
	const variableValues: Partial<DanteVariableValues> = {}

	if (
		variablesEnabled(self.config, 'routing') &&
		(variableTypes.length === 0 || variableTypes.some((type) => ROUTING_TYPES.has(type)))
	) {
		// first, so a live device sharing a remembered one's id keeps its own values
		addOfflineStatuses(self, variableValues, ipAddress)
		for (const [ip, device] of brandedEntries(self.devicesData)) {
			if (ipAddress === undefined || ip === ipAddress) addRoutingValues(self, ip, device, variableValues)
		}
	}

	// Device properties are still tracked when their variables are off; the Device Property
	// feedback reads them through the same accessor either way.
	if (variablesEnabled(self.config, 'device')) addDevicePropertyValues(self, variableValues, ipAddress, variableTypes)

	try {
		variablePublisher(self).setValues(variableValues)
	} catch (error) {
		logger.error('Error setting variables: ' + error)
	}
}

/** A subscription as the routing variables show it: `channel@device`, Dante's own notation. */
function subscriptionValue(source: { channelName: string; deviceName: string } | undefined): string {
	return source ? `${source.channelName}@${source.deviceName}` : ''
}

/**
 * The status of every remembered channel no live record has reported: all of them on a device that is
 * gone, and those still to be read on one that is back. The other routing variables keep their last
 * values, as a device that blips should, but this one says the route is working now, and nothing is
 * reporting that.
 */
function addOfflineStatuses(
	self: DanteInstance,
	variableValues: Partial<DanteVariableValues>,
	ipAddress: DeviceIp | undefined,
): void {
	for (const { name, ips } of channelFieldDevices(self)) {
		const id = variableDeviceKey({ name })
		if (id === undefined || (ipAddress !== undefined && !ips.includes(ipAddress))) continue
		const records = ips.map((ip) => self.devicesData[ip])

		for (const choice of self.rxChannelsChoices[name] ?? []) {
			if (records.some((device) => isAudioChannelRead(device?.audioRx?.[choice.id]))) continue
			variableValues[`${id}_rx_${choice.id}_status`] = SUBSCRIPTION_STATE_OFFLINE
		}
		// a video directory arrives whole, so once there is one every channel has been reported
		if (records.some((device) => device?.videoRx !== undefined)) continue
		for (const choice of self.videoRxChannelsChoices?.[name] ?? []) {
			variableValues[`${id}_rx_video_${choice.id}_status`] = SUBSCRIPTION_STATE_OFFLINE
		}
	}
}

/**
 * One device's routing values. See `DanteRoutingVariables`.
 *
 * An audio channel whose page has not arrived yet is skipped, not published as blank: a device
 * returning from a blip is re-read page by page, and its channels keep their last values until then
 * (see `addOfflineStatuses` for their status). Video directories arrive whole, so a channel missing
 * from one is gone rather than unread.
 */
function addRoutingValues(
	self: DanteInstance,
	ip: DeviceIp,
	device: DeviceData,
	variableValues: Partial<DanteVariableValues>,
): void {
	const id = variableDeviceKey(device)
	if (!device.name || id === undefined) return

	variableValues[`${id}_device_name`] = device.name

	for (const channel of channelNumbers(device.audioRx?.count)) {
		const record = device.audioRx?.[channel]
		if (!record || !isAudioChannelRead(record)) continue
		const source = getAudioRxChannelSource(self, ip, channel)
		variableValues[`${id}_rx_${channel}_name`] = record.name ?? ''
		variableValues[`${id}_rx_${channel}_label`] = channelDisplayLabel(record.name, channel)
		variableValues[`${id}_rx_${channel}_source`] = subscriptionValue(source)
		// The health of the subscription `_source` names. Every rx directory reply - a crosspoint's
		// confirmation, a change notification, a refresh - lands here, so this follows the device's
		// own status rather than what an action last asked for.
		variableValues[`${id}_rx_${channel}_status`] = source
			? subscriptionStateValue(record.subscriptionStatus)
			: SUBSCRIPTION_STATE_NOT_SUBSCRIBED
	}
	for (const channel of channelNumbers(device.audioTx?.count)) {
		const record = device.audioTx?.[channel]
		if (!record || !isAudioChannelRead(record)) continue
		const channelName = getChannelSubscriptionName(record)
		variableValues[`${id}_tx_${channel}_name`] = channelName ?? ''
		variableValues[`${id}_tx_${channel}_label`] = channelDisplayLabel(channelName, channel)
	}
	for (const channel of channelNumbers(device.videoRx?.count)) {
		const record = device.videoRx?.[channel]
		const source = getVideoRxChannelSource(self, ip, channel)
		variableValues[`${id}_rx_video_${channel}_name`] = record?.name ?? ''
		variableValues[`${id}_rx_video_${channel}_label`] = channelDisplayLabel(record?.name, channel)
		variableValues[`${id}_rx_video_${channel}_source`] = subscriptionValue(source)
		variableValues[`${id}_rx_video_${channel}_status`] = source
			? videoSubscriptionStatusLabel(record)
			: SUBSCRIPTION_STATE_NOT_SUBSCRIBED
	}
	for (const channel of channelNumbers(device.videoTx?.count)) {
		variableValues[`${id}_tx_video_${channel}_name`] = device.videoTx?.[channel]?.name ?? ''
		variableValues[`${id}_tx_video_${channel}_label`] = channelDisplayLabel(device.videoTx?.[channel]?.name, channel)
	}
}

/** The per-device property values, plus the `devices` list. */
function addDevicePropertyValues(
	self: DanteInstance,
	variableValues: Partial<DanteVariableValues>,
	ipAddress: DeviceIp | undefined,
	variableTypes: string[],
): void {
	if (!(variableTypes.length > 0)) {
		variableTypes = [...ALL_VARIABLE_TYPES]
	}

	const devices: string[] = []

	for (const [ip, device] of brandedEntries(self.devicesData)) {
		const deviceName = device.name
		if (deviceName) {
			devices.push(deviceName)
			// must match the ids UpdateVariableDefinitions registered
			const id = variableDeviceKey(device)

			if (id !== undefined && (ip == ipAddress || !ipAddress)) {
				for (const variableType of variableTypes) {
					switch (variableType) {
						case 'devices':
							break

						// Values come from `deviceProperty`, the same accessor the Device Property feedback
						// reads, so a variable and a feedback can never disagree about a device.
						case 'ip':
							variableValues[`${id}_ip`] = deviceProperty(device, ip, 'ip')
							break

						case 'locked':
							variableValues[`${id}_locked`] = deviceProperty(device, ip, 'locked')
							break

						case 'rx':
						case 'tx':
							variableValues[`${id}_${variableType}`] = deviceProperty(device, ip, variableType)
							break

						case 'rx_names':
						case 'tx_names':
							variableValues[`${id}_${variableType}`] = deviceProperty(device, ip, variableType)
							break

						case 'rx_video':
						case 'tx_video':
							variableValues[`${id}_${variableType}`] = deviceProperty(device, ip, variableType)
							break

						case 'rx_names_video':
						case 'tx_names_video':
							variableValues[`${id}_${variableType}`] = deviceProperty(device, ip, variableType)
							break

						// Split rather than grouped: each of these has its own value type in the schema, so a
						// single indexed write would be checked against the union of them all.
						case 'sr':
							variableValues[`${id}_sr`] = deviceProperty(device, ip, 'sr')
							break

						case 'latency':
							variableValues[`${id}_latency`] = deviceProperty(device, ip, 'latency')
							break

						case 'encoding':
							variableValues[`${id}_encoding`] = deviceProperty(device, ip, 'encoding')
							break

						case 'pullup':
							variableValues[`${id}_pullup`] = deviceProperty(device, ip, 'pullup')
							break

						case 'output_levels':
							variableValues[`${id}_output_levels`] = deviceProperty(device, ip, 'output_levels')
							break

						// one update category, two variables
						case 'manf':
							variableValues[`${id}_model_name`] = deviceProperty(device, ip, 'model_name')
							variableValues[`${id}_product_version`] = deviceProperty(device, ip, 'product_version')
							variableValues[`${id}_manufacturer`] = deviceProperty(device, ip, 'manufacturer')
							variableValues[`${id}_manufacturer_short`] = deviceProperty(device, ip, 'manufacturer_short')
							variableValues[`${id}_software_version`] = deviceProperty(device, ip, 'software_version')
							variableValues[`${id}_software_build`] = deviceProperty(device, ip, 'software_build')
							break

						// the versions reply, likewise
						case 'versions':
							variableValues[`${id}_dante_model`] = deviceProperty(device, ip, 'dante_model')
							variableValues[`${id}_dante_software_version`] = deviceProperty(device, ip, 'dante_software_version')
							variableValues[`${id}_hardware_version`] = deviceProperty(device, ip, 'hardware_version')
							variableValues[`${id}_dante_software_build`] = deviceProperty(device, ip, 'dante_software_build')
							variableValues[`${id}_hardware_build`] = deviceProperty(device, ip, 'hardware_build')
							break
					}
				}
			}
		}
	}

	variableValues.devices = devices
}
